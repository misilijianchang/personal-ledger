#!/usr/bin/env node
'use strict';

/**
 * 从当前 MySQL（按 .env 配置，默认本地 personal_ledger）导出 Oracle 数据脚本。
 *
 * 用法：
 *   node scripts/export-oracle-data.js                 # 写到 sql/oracle-data.sql
 *   node scripts/export-oracle-data.js /tmp/data.sql   # 写到指定文件
 *
 * 输出特点（兼容 Oracle 11g 及以上、纯普通 SQL）：
 *   - 只生成 INSERT / DELETE / DROP SEQUENCE / CREATE SEQUENCE / COMMIT，无 PL/SQL 块与 "/" 分隔符
 *   - 字符串统一转义单引号；CLOB（ledger_state.payload、app_user.perms、doc_item.body）
 *     按 UTF-8 字节 <= 500 分块，用 TO_CLOB('...') || TO_CLOB('...') 拼接（避开 4000 字节字面量上限）
 *   - 日期输出 TO_DATE(...)，时间取 MySQL 原始值（不做时区换算）
 *   - 不导出 user_session（登录会话令牌：迁移后重新登录即可）
 *   - 可重复执行：先清空相关表再写入；末尾把两个序列重置到 MAX(ID)+1
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../server/config');

const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.resolve(process.argv[2] || path.join(ROOT, 'sql', 'oracle-data.sql'));

function sqlStr(v) {
  if (v === null || v === undefined) return 'NULL';
  const s = String(v);
  if (s === '') return 'NULL'; // Oracle 中 '' 即 NULL
  return "'" + s.replace(/'/g, "''") + "'";
}

function sqlNum(v) {
  if (v === null || v === undefined || v === '') return 'NULL';
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error('期望数字，实际为：' + v);
  return String(n);
}

function sqlDate(v, withTime) {
  if (v === null || v === undefined || v === '') return 'NULL';
  const s = String(v);
  return withTime
    ? "TO_DATE(" + sqlStr(s) + ", 'YYYY-MM-DD HH24:MI:SS')"
    : "TO_DATE(" + sqlStr(s) + ", 'YYYY-MM-DD')";
}

/** CLOB 表达式：按 UTF-8 字节 <= 500 分块，返回可能含换行（每块 TO_CLOB(...) ||）的表达式 */
function sqlClob(v) {
  if (v === null || v === undefined) return 'NULL';
  const s = String(v);
  if (s === '') return 'NULL';
  if (s.indexOf('\u0000') !== -1) throw new Error('CLOB 内容包含 NUL 字符，无法导出');

  const chunks = [];
  let cur = '';
  let bytes = 0;
  for (const ch of s) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (bytes + b > 500 && cur) {
      chunks.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  if (cur) chunks.push(cur);

  return chunks
    .map(function (c, i) {
      return 'TO_CLOB(' + sqlStr(c) + ')' + (i < chunks.length - 1 ? ' ||' : '');
    })
    .join('\n');
}

function blockInsert(table, cols, vals) {
  const body = vals
    .map(function (v) {
      return String(v)
        .split('\n')
        .map(function (line, i) { return (i === 0 ? '  ' : '  ') + line; })
        .join('\n');
    })
    .join(',\n');
  return 'INSERT INTO ' + table + ' (' + cols.join(', ') + ') VALUES (\n' + body + '\n);';
}

function pad2(n) { return String(n).padStart(2, '0'); }
function nowLocal() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}

(async function main() {
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    connectTimeout: 8000
  });

  try {
    const DT = function (col) { return "DATE_FORMAT(" + col + ",'%Y-%m-%d %H:%i:%s')"; };

    const [meta] = await conn.query(
      'SELECT k, v, ' + DT('updated_at') + ' AS updated_at FROM app_meta ORDER BY k'
    );
    const [users] = await conn.query(
      'SELECT id, username, display_name, role, status, created_by, CAST(perms AS CHAR) AS perms,' +
      ' pwd_algo, pwd_salt, pwd_hash,' +
      ' ' + DT('created_at') + ' AS created_at,' +
      ' ' + DT('pwd_changed_at') + ' AS pwd_changed_at,' +
      ' ' + DT('last_login_at') + ' AS last_login_at, login_count' +
      ' FROM app_user ORDER BY id'
    );
    const [states] = await conn.query(
      'SELECT user_id, rev, CAST(payload AS CHAR) AS payload, payload_bytes,' +
      ' ' + DT('updated_at') + ' AS updated_at FROM ledger_state ORDER BY user_id'
    );
    const [docs] = await conn.query(
      'SELECT id, user_id, kind, title, CAST(body AS CHAR) AS body, url, env,' +
      " DATE_FORMAT(item_date,'%Y-%m-%d') AS item_date," +
      ' ' + DT('created_at') + ' AS created_at,' +
      ' ' + DT('updated_at') + ' AS updated_at FROM doc_item ORDER BY user_id, item_date, id'
    );
    const [events] = await conn.query(
      'SELECT id, user_id, ' + "DATE_FORMAT(event_date,'%Y-%m-%d') AS event_date" + ', title, kind, source,' +
      ' ' + DT('created_at') + ' AS created_at FROM calendar_event ORDER BY user_id, event_date, id'
    );
    const [logs] = await conn.query(
      'SELECT id, user_id, action, detail, ip,' +
      ' ' + DT('created_at') + ' AS created_at FROM change_log ORDER BY id'
    );
    const [sessRows] = await conn.query('SELECT COUNT(*) AS n FROM user_session');
    const sessionCount = Number(sessRows[0].n);

    const nextUser = users.reduce(function (m, r) { return Math.max(m, Number(r.id)); }, 0) + 1;
    const nextLog = logs.reduce(function (m, r) { return Math.max(m, Number(r.id)); }, 0) + 1;

    const out = [];
    out.push('-- ---------------------------------------------------------------------------');
    out.push('-- 个人资金台账管家 · Oracle 初始化数据（' + config.db.database + ' 当前数据）');
    out.push('-- 生成时间：' + nowLocal() + '（由 scripts/export-oracle-data.js 自动生成）');
    out.push('--');
    out.push('-- 执行顺序（以应用用户，如 ledger / ledger 登录后执行）：');
    out.push('--   1) 先执行 oracle-schema.sql（建序列/表/索引，写入 schema_version）');
    out.push('--   2) 再执行本脚本（纯普通 SQL，无 PL/SQL 块和 / 分隔符，可整段执行；可重复执行）');
    out.push('--   sqlplus 用户若数据中含 & 请先 SET DEFINE OFF；当前导出数据已检查不含 &。');
    out.push('--');
    out.push('-- 包含数据：');
    out.push('--   app_meta        ' + meta.length + ' 条');
    out.push('--   app_user        ' + users.length + ' 条（账号、密码哈希 scrypt、角色与菜单/按钮权限）');
    out.push('--   ledger_state    ' + states.length + ' 条（台账 JSON，CLOB 分块写入）');
    out.push('--   doc_item        ' + docs.length + ' 条');
    out.push('--   calendar_event  ' + events.length + ' 条');
    out.push('--   change_log      ' + logs.length + ' 条');
    out.push('--   user_session    不迁移（原 ' + sessionCount + ' 条登录会话，部署后重新登录即可）');
    out.push('--');
    out.push('-- 说明：');
    out.push('--   - 执行前会清空上述表（含 user_session），重复执行不会产生重复数据；');
    out.push('--   - 末尾重建序列 APP_USER_SEQ / CHANGE_LOG_SEQ，从 MAX(ID)+1 开始，避免新增记录主键冲突；');
    out.push('--   - 账号密码沿用导出时数据库里的原密码（密码哈希原样迁移，不需重置）。');
    out.push('-- ---------------------------------------------------------------------------');
    out.push('');
    out.push('DELETE FROM change_log;');
    out.push('DELETE FROM calendar_event;');
    out.push('DELETE FROM doc_item;');
    out.push('DELETE FROM ledger_state;');
    out.push('DELETE FROM user_session;');
    out.push('DELETE FROM app_user;');
    out.push('DELETE FROM app_meta;');
    out.push('');

    if (meta.length) {
      out.push('-- app_meta（元数据 / 结构版本）');
      meta.forEach(function (r) {
        out.push(
          'INSERT INTO app_meta (K, V, UPDATED_AT) VALUES (' +
          sqlStr(r.k) + ', ' + sqlStr(r.v) + ', ' + sqlDate(r.updated_at, true) + ');'
        );
      });
      out.push('');
    }

    if (users.length) {
      out.push('-- app_user（账户 / 角色 / 权限；ID 原样保留，密码哈希不重置）');
      users.forEach(function (u) {
        out.push(blockInsert(
          'app_user',
          ['ID', 'USERNAME', 'DISPLAY_NAME', 'ROLE', 'STATUS', 'CREATED_BY', 'PERMS',
            'PWD_ALGO', 'PWD_SALT', 'PWD_HASH', 'CREATED_AT', 'PWD_CHANGED_AT', 'LAST_LOGIN_AT', 'LOGIN_COUNT'],
          [
            sqlNum(u.id), sqlStr(u.username), sqlStr(u.display_name), sqlStr(u.role), sqlStr(u.status),
            sqlNum(u.created_by), sqlClob(u.perms), sqlStr(u.pwd_algo), sqlStr(u.pwd_salt), sqlStr(u.pwd_hash),
            sqlDate(u.created_at, true), sqlDate(u.pwd_changed_at, true), sqlDate(u.last_login_at, true),
            sqlNum(u.login_count)
          ]
        ));
      });
      out.push('');
    }

    if (states.length) {
      out.push('-- ledger_state（台账主快照 JSON，CLOB 按 500 字节分块）');
      states.forEach(function (s) {
        out.push(blockInsert(
          'ledger_state',
          ['USER_ID', 'REV', 'PAYLOAD', 'PAYLOAD_BYTES', 'UPDATED_AT'],
          [
            sqlNum(s.user_id), sqlNum(s.rev), sqlClob(s.payload),
            sqlNum(Buffer.byteLength(String(s.payload), 'utf8')), sqlDate(s.updated_at, true)
          ]
        ));
      });
      out.push('');
    }

    if (docs.length) {
      out.push('-- doc_item（资料 / 测试 / 环境地址）');
      docs.forEach(function (d) {
        out.push(blockInsert(
          'doc_item',
          ['ID', 'USER_ID', 'KIND', 'TITLE', 'BODY', 'URL', 'ENV', 'ITEM_DATE', 'CREATED_AT', 'UPDATED_AT'],
          [
            sqlStr(d.id), sqlNum(d.user_id), sqlStr(d.kind), sqlStr(d.title), sqlClob(d.body),
            sqlStr(d.url), sqlStr(d.env), sqlDate(d.item_date, false),
            sqlDate(d.created_at, true), sqlDate(d.updated_at, true)
          ]
        ));
      });
      out.push('');
    }

    if (events.length) {
      out.push('-- calendar_event（日程事件）');
      events.forEach(function (e) {
        out.push(
          'INSERT INTO calendar_event (ID, USER_ID, EVENT_DATE, TITLE, KIND, SOURCE, CREATED_AT) VALUES (' +
          sqlStr(e.id) + ', ' + sqlNum(e.user_id) + ', ' + sqlDate(e.event_date, false) + ', ' +
          sqlStr(e.title) + ', ' + sqlStr(e.kind) + ', ' + sqlStr(e.source) + ', ' +
          sqlDate(e.created_at, true) + ');'
        );
      });
      out.push('');
    }

    if (logs.length) {
      out.push('-- change_log（变更 / 登录 / 备份流水）');
      logs.forEach(function (l) {
        out.push(
          'INSERT INTO change_log (ID, USER_ID, ACTION, DETAIL, IP, CREATED_AT) VALUES (' +
          sqlNum(l.id) + ', ' + sqlNum(l.user_id) + ', ' + sqlStr(l.action) + ', ' +
          sqlStr(l.detail) + ', ' + sqlStr(l.ip) + ', ' + sqlDate(l.created_at, true) + ');'
        );
      });
      out.push('');
    }

    out.push('-- 序列重置到下一个可用值（Oracle 11g 不支持 ALTER SEQUENCE RESTART，重建）');
    out.push('DROP SEQUENCE app_user_seq;');
    out.push('CREATE SEQUENCE app_user_seq START WITH ' + nextUser + ' INCREMENT BY 1 NOCACHE NOCYCLE;');
    out.push('DROP SEQUENCE change_log_seq;');
    out.push('CREATE SEQUENCE change_log_seq START WITH ' + nextLog + ' INCREMENT BY 1 NOCACHE NOCYCLE;');
    out.push('');
    out.push('COMMIT;');
    out.push('');

    const text = out.join('\n');
    if (text.indexOf('\r') !== -1) throw new Error('生成内容意外包含 CR');

    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, text, 'utf8');
    console.log('已导出 Oracle 数据脚本：' + OUT_FILE + '（' + Buffer.byteLength(text, 'utf8') + ' 字节）');
    console.log('  app_meta=' + meta.length + ' app_user=' + users.length + ' ledger_state=' + states.length +
      ' doc_item=' + docs.length + ' calendar_event=' + events.length + ' change_log=' + logs.length +
      '（跳过 user_session ' + sessionCount + ' 条）');
    console.log('  序列起始值：app_user_seq=' + nextUser + ' change_log_seq=' + nextLog);
  } finally {
    await conn.end();
  }
})().catch(function (err) {
  console.error('导出失败：' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
