'use strict';

const crypto = require('crypto');
const db = require('./db');
const config = require('./config');
const { hashPassword, verifyPassword, newToken } = require('./lib/security');

/* ------------------------------------------------------------------ 账户 */

const USER_COLS = 'id, username, display_name, role, status, created_by, perms, pwd_algo, pwd_salt, pwd_hash,' +
  ' created_at, pwd_changed_at, last_login_at, login_count';

/** 是否已经建过账户（用于判断首次使用） */
async function countUsers() {
  const [rows] = await db.getPool().query('SELECT COUNT(*) AS n FROM app_user');
  return Number(rows[0].n);
}

/** 兼容旧调用：取最早创建的账户 */
async function findUser() {
  const [rows] = await db.getPool().query('SELECT ' + USER_COLS + ' FROM app_user ORDER BY id LIMIT 1');
  return rows[0] || null;
}

async function findUserById(id) {
  const [rows] = await db.getPool().query('SELECT ' + USER_COLS + ' FROM app_user WHERE id = ? LIMIT 1', [id]);
  return rows[0] || null;
}

async function findUserByUsername(username) {
  const [rows] = await db.getPool().query(
    'SELECT ' + USER_COLS + ' FROM app_user WHERE username = ? LIMIT 1',
    [String(username || '')]
  );
  return rows[0] || null;
}

/** 用户列表（含各自数据量，供管理页展示） */
async function listUsers() {
  const [rows] = await db.getPool().query(
    'SELECT u.id, u.username, u.display_name, u.role, u.status, u.perms, u.created_at, u.created_by,' +
    ' u.last_login_at, u.login_count,' +
    ' (SELECT COUNT(*) FROM ledger_state s WHERE s.user_id = u.id) AS has_state,' +
    ' (SELECT COUNT(*) FROM doc_item d WHERE d.user_id = u.id) AS docs,' +
    ' (SELECT COUNT(*) FROM calendar_event e WHERE e.user_id = u.id) AS events,' +
    ' (SELECT COUNT(*) FROM user_session x WHERE x.user_id = u.id AND x.expires_at > NOW()) AS sessions' +
    ' FROM app_user u ORDER BY u.id'
  );
  return rows;
}

async function countAdmins() {
  const [rows] = await db.getPool().query(
    "SELECT COUNT(*) AS n FROM app_user WHERE role = 'admin' AND status = 'active'"
  );
  return Number(rows[0].n);
}

/**
 * 创建账户。
 * 支持 createUser(plainPassword)（首次初始化）与 createUser({username, password, role, displayName, createdBy})
 */
async function createUser(input) {
  const opts = typeof input === 'string' ? { password: input } : (input || {});
  const username = String(opts.username || 'owner').slice(0, 64);
  const pwd = hashPassword(String(opts.password || ''));
  const role = opts.role === 'admin' ? 'admin' : 'member';
  const displayName = opts.displayName ? String(opts.displayName).slice(0, 64) : null;
  const createdBy = opts.createdBy || null;

  const [res] = await db.getPool().query(
    'INSERT INTO app_user (username, display_name, role, status, created_by, pwd_algo, pwd_salt, pwd_hash)' +
    ' VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [username, displayName, role, 'active', createdBy, pwd.algo, pwd.salt, pwd.hash]
  );
  return { id: res.insertId, username: username, displayName: displayName, role: role };
}

/** 改角色 / 状态 / 显示名 / 权限（perms 传已规范化的 {menus,btns}） */
async function updateUser(id, patch) {
  const sets = [];
  const args = [];
  if (patch.role !== undefined) {
    sets.push('role = ?');
    args.push(patch.role === 'admin' ? 'admin' : 'member');
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    args.push(patch.status === 'disabled' ? 'disabled' : 'active');
  }
  if (patch.displayName !== undefined) {
    sets.push('display_name = ?');
    args.push(patch.displayName ? String(patch.displayName).slice(0, 64) : null);
  }
  if (patch.perms !== undefined) {
    sets.push('perms = ?');
    args.push(patch.perms ? JSON.stringify(patch.perms) : null);
  }
  if (!sets.length) return false;
  args.push(id);
  await db.getPool().query('UPDATE app_user SET ' + sets.join(', ') + ' WHERE id = ?', args);
  return true;
}

/** 删除账户：台账 / 资料 / 日程 / 会话由外键级联清除 */
async function deleteUser(id) {
  await db.getPool().query('DELETE FROM change_log WHERE user_id = ?', [id]).catch(function () {});
  await db.getPool().query('DELETE FROM app_user WHERE id = ?', [id]);
}

async function updatePassword(userId, plain) {
  const pwd = hashPassword(plain);
  await db.getPool().query(
    'UPDATE app_user SET pwd_algo = ?, pwd_salt = ?, pwd_hash = ?, pwd_changed_at = NOW() WHERE id = ?',
    [pwd.algo, pwd.salt, pwd.hash, userId]
  );
  // 改密后踢掉其它设备的会话，只保留当前浏览器的 token
  await db.getPool().query('DELETE FROM user_session WHERE user_id = ?', [userId]);
}

async function checkPassword(user, plain) {
  if (!user) return false;
  return verifyPassword(plain, { salt: user.pwd_salt, hash: user.pwd_hash });
}

async function touchLogin(userId) {
  await db.getPool().query('UPDATE app_user SET last_login_at = NOW(), login_count = login_count + 1 WHERE id = ?', [userId]);
}

/* ------------------------------------------------------------------ 会话 */

async function createSession(userId, opts) {
  const token = newToken();
  const remember = !!opts.remember;
  const hours = remember ? config.session.rememberDays * 24 : config.session.idleHours;
  await db.getPool().query(
    'INSERT INTO user_session (token, user_id, remember, ip, user_agent, expires_at)' +
    ' VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))',
    [token, userId, remember ? 1 : 0, (opts.ip || '').slice(0, 45), String(opts.ua || '').slice(0, 255), hours]
  );
  return { token, remember, maxAgeMs: remember ? hours * 3600 * 1000 : null };
}

async function findSession(token) {
  if (!token) return null;
  const [rows] = await db.getPool().query(
    'SELECT s.token, s.user_id, s.remember, s.expires_at, u.username, u.role, u.status, u.display_name, u.perms' +
    ' FROM user_session s JOIN app_user u ON u.id = s.user_id' +
    " WHERE s.token = ? AND s.expires_at > NOW() AND u.status = 'active' LIMIT 1",
    [token]
  );
  const row = rows[0];
  if (!row) return null;
  db.getPool().query('UPDATE user_session SET last_seen_at = NOW() WHERE token = ?', [token]).catch(() => {});
  return row;
}

async function deleteSession(token) {
  if (!token) return;
  await db.getPool().query('DELETE FROM user_session WHERE token = ?', [token]);
}

async function purgeSessions() {
  await db.getPool().query('DELETE FROM user_session WHERE expires_at <= NOW()');
}

/** 踢掉某个用户的全部会话（停用账户 / 重置密码时用） */
async function purgeSessionsOf(userId) {
  await db.getPool().query('DELETE FROM user_session WHERE user_id = ?', [userId]);
}

/* ------------------------------------------------------- 台账主快照 / 资料 */

const docKinds = { doc: 'docs', test: 'testDocs', env: 'envs' };
const docKindOf = { docs: 'doc', testDocs: 'test', envs: 'env' };
const ENV_OK = ['dev', 'test', 'prod', 'other'];
const EVENT_KINDS = ['note', 'pay', 'other'];

const sigCache = new Map();   // userId -> 资料/日程签名，内容未变时跳过重写

function shortId() {
  return crypto.randomBytes(8).toString('hex');
}

function str(v, max) {
  return String(v == null ? '' : v).slice(0, max).trim();
}

function isoDate(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : new Date().toISOString().slice(0, 10);
}

function collectDocs(payload) {
  const rows = [];
  Object.keys(docKinds).forEach((kind) => {
    const list = Array.isArray(payload[docKinds[kind]]) ? payload[docKinds[kind]] : [];
    list.slice(0, config.limits.maxDocs).forEach((it) => {
      if (!it || typeof it !== 'object') return;
      const title = str(it.title, 200);
      const body = str(it.body, 20000);
      const url = str(it.url, 1000);
      if (!title && !body && !url) return;
      const id = /^[A-Za-z0-9_-]{1,24}$/.test(it.id || '') ? it.id : shortId();
      rows.push({
        id,
        kind,
        title: title || url.replace(/^https?:\/\//, '').slice(0, 200) || '未命名',
        body,
        url,
        env: ENV_OK.indexOf(it.env) >= 0 ? it.env : 'other',
        item_date: isoDate(it.at)
      });
    });
  });
  return rows;
}

function collectEvents(payload) {
  const list = Array.isArray(payload.events) ? payload.events : [];
  const out = [];
  list.slice(0, config.limits.maxEvents).forEach((e) => {
    if (!e || typeof e !== 'object') return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || ''))) return;
    const title = str(e.title, 200);
    if (!title) return;
    out.push({
      id: /^[A-Za-z0-9_-]{1,24}$/.test(e.id || '') ? e.id : shortId(),
      event_date: e.date,
      title,
      kind: EVENT_KINDS.indexOf(e.kind) >= 0 ? e.kind : 'note',
      source: e.source === 'bulk' ? 'bulk' : 'manual'
    });
  });
  return out;
}

function signature(docs, events) {
  return crypto.createHash('sha1').update(JSON.stringify([docs, events])).digest('hex');
}

async function readDocs(userId) {
  const [rows] = await db.getPool().query(
    'SELECT id, kind, title, body, url, env, item_date FROM doc_item WHERE user_id = ? ORDER BY item_date DESC, updated_at DESC',
    [userId]
  );
  const out = { doc: [], test: [], env: [] };
  rows.forEach((r) => {
    const key = docKinds[r.kind];
    if (!key) return;
    out[r.kind].push({
      id: r.id,
      title: r.title,
      body: r.body || '',
      url: r.url || '',
      env: r.env,
      at: r.item_date
    });
  });
  return { docs: out.doc, testDocs: out.test, envs: out.env };
}

async function readEvents(userId) {
  const [rows] = await db.getPool().query(
    'SELECT id, event_date, title, kind, source FROM calendar_event WHERE user_id = ? ORDER BY event_date, created_at',
    [userId]
  );
  return rows.map((r) => ({ id: r.id, date: r.event_date, title: r.title, kind: r.kind, source: r.source }));
}

async function getStateDoc(userId) {
  const [rows] = await db.getPool().query(
    'SELECT rev, payload, updated_at FROM ledger_state WHERE user_id = ? LIMIT 1',
    [userId]
  );
  const docs = await readDocs(userId);
  const events = await readEvents(userId);
  if (!rows.length) {
    return { state: null, rev: 0, savedAt: null, docs, events };
  }
  const row = rows[0];
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
  return {
    state: Object.assign({}, payload, { docs: docs.docs, testDocs: docs.testDocs, envs: docs.envs, events }),
    rev: row.rev,
    savedAt: row.updated_at,
    docs,
    events
  };
}

/**
 * 保存整份台账快照：
 * 主 JSON 存 ledger_state，资料/日程拆分到 doc_item / calendar_event（同一事务）。
 */
async function saveStateDoc(userId, payload, meta) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const err = new Error('台账数据格式不正确');
    err.status = 400;
    throw err;
  }

  const docs = collectDocs(payload);
  const events = collectEvents(payload);
  const main = Object.assign({}, payload);
  delete main.docs;
  delete main.testDocs;
  delete main.envs;
  delete main.events;

  const json = JSON.stringify(main);
  if (Buffer.byteLength(json) > 3 * 1024 * 1024) {
    const err = new Error('台账数据过大（>3MB），请检查导入内容');
    err.status = 413;
    throw err;
  }

  const sig = signature(docs, events);
  const conn = await db.getPool().getConnection();
  let rev = 0;
  try {
    await conn.beginTransaction();

    await conn.query(
      'INSERT INTO ledger_state (user_id, rev, payload, payload_bytes) VALUES (?, 1, ?, ?)' +
      ' ON DUPLICATE KEY UPDATE rev = rev + 1, payload = VALUES(payload), payload_bytes = VALUES(payload_bytes)',
      [userId, json, Buffer.byteLength(json)]
    );
    const [rows] = await conn.query('SELECT rev FROM ledger_state WHERE user_id = ?', [userId]);
    rev = rows[0].rev;

    if (sigCache.get(userId) !== sig) {
      await conn.query('DELETE FROM doc_item WHERE user_id = ?', [userId]);
      if (docs.length) {
        const values = docs.map((d) => [d.id, userId, d.kind, d.title, d.body, d.url, d.env, d.item_date]);
        await conn.query(
          'INSERT INTO doc_item (id, user_id, kind, title, body, url, env, item_date) VALUES ?',
          [values]
        );
      }
      await conn.query('DELETE FROM calendar_event WHERE user_id = ?', [userId]);
      if (events.length) {
        const values = events.map((e) => [e.id, userId, e.event_date, e.title, e.kind, e.source]);
        await conn.query(
          'INSERT INTO calendar_event (id, user_id, event_date, title, kind, source) VALUES ?',
          [values]
        );
      }
      sigCache.set(userId, sig);
    }

    await conn.query(
      'INSERT INTO change_log (user_id, action, detail, ip) VALUES (?, ?, ?, ?)',
      [userId, 'state.save', 'rev=' + rev + ' docs=' + docs.length + ' events=' + events.length, (meta && meta.ip ? meta.ip : '').slice(0, 45)]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return { rev, savedAt: new Date().toISOString(), docs: docs.length, events: events.length };
}

async function stats(userId) {
  const [rows] = await db.getPool().query(
    'SELECT (SELECT COUNT(*) FROM doc_item WHERE user_id = ?) AS docs,' +
    ' (SELECT COUNT(*) FROM calendar_event WHERE user_id = ?) AS events,' +
    ' (SELECT COUNT(*) FROM ledger_state WHERE user_id = ?) AS snapshots',
    [userId, userId, userId]
  );
  return rows[0];
}

async function getMeta(key) {
  const [rows] = await db.getPool().query('SELECT v FROM app_meta WHERE k = ? LIMIT 1', [String(key)]);
  return rows.length ? rows[0].v : null;
}

async function setMeta(key, value) {
  await db.getPool().query(
    'INSERT INTO app_meta (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)',
    [String(key), String(value)]
  );
}

async function logChange(userId, action, detail, ip) {
  try {
    await db.getPool().query(
      'INSERT INTO change_log (user_id, action, detail, ip) VALUES (?, ?, ?, ?)',
      [userId || null, String(action).slice(0, 32), String(detail || '').slice(0, 255), String(ip || '').slice(0, 45)]
    );
  } catch (err) {
    /* 审计失败不影响主流程 */
  }
}

module.exports = {
  countUsers,
  findUser,
  findUserById,
  findUserByUsername,
  listUsers,
  countAdmins,
  createUser,
  updateUser,
  deleteUser,
  updatePassword,
  checkPassword,
  touchLogin,
  createSession,
  findSession,
  deleteSession,
  purgeSessions,
  purgeSessionsOf,
  getStateDoc,
  saveStateDoc,
  readDocs,
  readEvents,
  stats,
  getMeta,
  setMeta,
  logChange
};
