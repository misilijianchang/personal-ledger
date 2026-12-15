'use strict';

const fs = require('fs');
const mysql = require('mysql2/promise');
const config = require('./config');
const permsLib = require('./lib/perms');

let pool = null;
let ready = false;
let lastError = null;
let lastTryAt = 0;
let schemaVersion = null;

/** 拆分 schema.sql 为单条语句；自动跳过 CREATE DATABASE / USE（库名由配置决定） */
function splitStatements(sql) {
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((chunk) => chunk.replace(/^(?:\s*--[^\n]*\r?\n)+/, '').trim())
    .filter((chunk) => {
      if (!chunk) return false;
      if (/^CREATE\s+DATABASE/i.test(chunk)) return false;
      if (/^USE\s+/i.test(chunk)) return false;
      return true;
    })
    .map((chunk) => chunk + ';');
}

async function ensureDatabase() {
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: false,
    connectTimeout: 8000
  });
  try {
    await conn.query(
      'CREATE DATABASE IF NOT EXISTS `' + config.db.database.replace(/`/g, '') +
      '` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci'
    );
  } finally {
    await conn.end();
  }
}

/**
 * 结构迁移：v1（单账户）→ v2（多用户 / 角色 / 状态）→ v3（权限按用户存 app_user.perms）
 * 幂等：列或索引已存在就跳过，可反复执行。
 */
async function migrate(conn) {
  const [cols] = await conn.query(
    'SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
    [config.db.database, 'app_user']
  );
  const has = new Set(cols.map(function (c) { return c.name; }));

  const steps = [
    { col: 'display_name', sql: "ALTER TABLE `app_user` ADD COLUMN `display_name` VARCHAR(64) NULL COMMENT '显示名，可留空' AFTER `username`" },
    { col: 'role', sql: "ALTER TABLE `app_user` ADD COLUMN `role` ENUM('admin','member') NOT NULL DEFAULT 'member' COMMENT 'admin=管理员 member=普通用户' AFTER `display_name`" },
    { col: 'status', sql: "ALTER TABLE `app_user` ADD COLUMN `status` ENUM('active','disabled') NOT NULL DEFAULT 'active' COMMENT 'disabled 无法登录' AFTER `role`" },
    { col: 'created_by', sql: "ALTER TABLE `app_user` ADD COLUMN `created_by` BIGINT UNSIGNED NULL COMMENT '由哪个管理员创建' AFTER `status`" },
    { col: 'perms', sql: "ALTER TABLE `app_user` ADD COLUMN `perms` JSON NULL COMMENT '该用户的菜单/按钮权限（只记录隐藏项）' AFTER `created_by`" }
  ];
  for (const step of steps) {
    if (!has.has(step.col)) await conn.query(step.sql);
  }

  const [idx] = await conn.query("SHOW INDEX FROM `app_user` WHERE Key_name = 'idx_role_status'");
  if (!idx.length) {
    await conn.query('ALTER TABLE `app_user` ADD KEY `idx_role_status` (`role`, `status`)');
  }

  /* 保证至少有一个管理员：升级时把最早创建的账户提为 admin */
  const [admins] = await conn.query("SELECT COUNT(*) AS n FROM `app_user` WHERE `role` = 'admin'");
  if (!Number(admins[0].n)) {
    const [first] = await conn.query('SELECT `id` FROM `app_user` ORDER BY `id` LIMIT 1');
    if (first.length) {
      await conn.query("UPDATE `app_user` SET `role` = 'admin' WHERE `id` = ?", [first[0].id]);
    }
  }

  /* v3：把旧版存于各用户台账 JSON（ledger_state.payload.perms）里的权限搬到 app_user.perms，并清理旧字段 */
  await conn.query(
    "UPDATE `app_user` u JOIN `ledger_state` s ON s.user_id = u.id" +
    " SET u.`perms` = JSON_EXTRACT(s.`payload`, '$.perms')" +
    " WHERE u.`perms` IS NULL" +
    " AND JSON_EXTRACT(s.`payload`, '$.perms') IS NOT NULL" +
    " AND JSON_TYPE(JSON_EXTRACT(s.`payload`, '$.perms')) = 'OBJECT'"
  );
  const [legacy] = await conn.query(
    "SELECT `user_id` FROM `ledger_state` WHERE JSON_CONTAINS_PATH(`payload`, 'one', '$.perms')"
  );
  if (legacy.length) {
    await conn.query(
      "UPDATE `ledger_state` SET `payload` = JSON_REMOVE(`payload`, '$.perms')," +
      " `payload_bytes` = LENGTH(CAST(JSON_REMOVE(`payload`, '$.perms') AS CHAR))" +
      " WHERE JSON_CONTAINS_PATH(`payload`, 'one', '$.perms')"
    );
  }
  /* 清洗已有 perms（白名单、锁定菜单、去空值） */
  const [saved] = await conn.query('SELECT `id`, `perms` FROM `app_user` WHERE `perms` IS NOT NULL');
  for (const row of saved) {
    const cleaned = permsLib.parse(row.perms);
    const isEmpty = permsLib.count(cleaned) === 0;
    const nextJson = isEmpty ? null : JSON.stringify(cleaned);
    if (nextJson === null) {
      await conn.query('UPDATE `app_user` SET `perms` = NULL WHERE `id` = ?', [row.id]);
    } else if (typeof row.perms === 'string' && row.perms !== nextJson) {
      await conn.query('UPDATE `app_user` SET `perms` = ? WHERE `id` = ?', [nextJson, row.id]);
    }
  }

  await conn.query(
    "INSERT INTO `app_meta` (`k`, `v`) VALUES ('schema_version', '3')" +
    ' ON DUPLICATE KEY UPDATE `v` = VALUES(`v`)'
  );
}

async function ensureSchema() {
  const sql = fs.readFileSync(config.schemaFile, 'utf8');
  const list = splitStatements(sql);
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    multipleStatements: false,
    connectTimeout: 8000
  });
  try {
    for (const stmt of list) {
      await conn.query(stmt);
    }
    await migrate(conn);
    const [rows] = await conn.query('SELECT v FROM app_meta WHERE k = ?', ['schema_version']);
    schemaVersion = rows.length ? rows[0].v : null;
  } finally {
    await conn.end();
  }
}

function createPool() {
  return mysql.createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    waitForConnections: true,
    connectionLimit: config.db.connectionLimit,
    queueLimit: 0,
    charset: 'utf8mb4',
    timezone: 'local',
    dateStrings: true,
    supportBigNumbers: true,
    enableKeepAlive: true
  });
}

/** 启动时初始化：建库 → 建表 → 建连接池 */
async function init() {
  lastTryAt = Date.now();
  try {
    await ensureDatabase();
    await ensureSchema();
    if (!pool) pool = createPool();
    const conn = await pool.getConnection();
    try {
      await conn.query('SELECT 1');
    } finally {
      conn.release();
    }
    ready = true;
    lastError = null;
    return true;
  } catch (err) {
    ready = false;
    lastError = err;
    return false;
  }
}

/** 惰性重启：数据库晚于服务启动时，10 秒后自动重试 */
async function ensureReady() {
  if (ready) return true;
  if (Date.now() - lastTryAt < 10000) return false;
  return init();
}

function getPool() {
  if (!pool) throw new Error('数据库连接池尚未初始化');
  return pool;
}

async function health() {
  if (!ready) {
    return { ok: false, error: errorText(lastError) };
  }
  try {
    const [rows] = await getPool().query('SELECT VERSION() AS version, DATABASE() AS db, NOW() AS now');
    const [counts] = await getPool().query(
      'SELECT (SELECT COUNT(*) FROM app_user) AS users, (SELECT COUNT(*) FROM doc_item) AS docs,' +
      ' (SELECT COUNT(*) FROM calendar_event) AS events'
    );
    return {
      ok: true,
      server: rows[0].version,
      database: rows[0].db,
      now: rows[0].now,
      pool: { size: getPool().pool._allConnections.length, free: getPool().pool._freeConnections.length },
      counts: counts[0],
      schemaVersion
    };
  } catch (err) {
    ready = false;
    lastError = err;
    return { ok: false, error: errorText(err) };
  }
}

function errorText(err) {
  if (!err) return '未知错误';
  const map = {
    ER_ACCESS_DENIED_ERROR: '用户名或密码不正确',
    ER_BAD_DB_ERROR: '数据库不存在',
    ECONNREFUSED: 'MySQL 服务未启动或端口不对',
    ENOTFOUND: '数据库主机地址无法解析',
    ETIMEDOUT: '连接数据库超时'
  };
  return (map[err.code] || err.code || '') + (map[err.code] ? '' : ' ' + err.message);
}

/** 运行期连接异常（MySQL 挂掉/断链）时标记不可用，交给确保重连逻辑处理 */
function markDown(err) {
  ready = false;
  lastError = err || new Error('数据库连接中断');
}

async function close() {
  if (!pool) return;
  try {
    await pool.end();
  } catch (err) {
    /* 忽略关闭异常 */
  }
  pool = null;
  ready = false;
}

module.exports = {
  init,
  ensureReady,
  getPool,
  health,
  close,
  errorText,
  lastErrorText: () => errorText(lastError),
  isReady: () => ready,
  markDown,
  config
};
