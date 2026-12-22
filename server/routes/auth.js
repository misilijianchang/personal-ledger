'use strict';

const express = require('express');
const config = require('../config');
const repo = require('../repository');
const permsLib = require('../lib/perms');
const pwdLib = require('../lib/password');
const { readCookie, asyncRoute, clientIp, httpError } = require('../lib/http');

const router = express.Router();

/* 登录失败计数：同一 IP 连续 5 次错误锁 60 秒 */
const failures = new Map();

function failKey(req) {
  return clientIp(req) || 'local';
}

function checkLock(req) {
  const rec = failures.get(failKey(req));
  if (rec && rec.until > Date.now()) {
    const secs = Math.ceil((rec.until - Date.now()) / 1000);
    throw httpError(429, '密码错误次数过多，请 ' + secs + ' 秒后再试');
  }
}

function noteFail(req) {
  const key = failKey(req);
  const rec = failures.get(key) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= config.limits.loginFails) {
    rec.until = Date.now() + config.limits.loginLockMs;
    rec.count = 0;
  }
  failures.set(key, rec);
}

function clearFail(req) {
  failures.delete(failKey(req));
}

function setSessionCookie(res, session) {
  const opts = {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.session.secure,
    path: '/'
  };
  if (session.maxAgeMs) opts.maxAge = session.maxAgeMs;
  res.cookie(config.session.cookie, session.token, opts);
}

function clearSessionCookie(res) {
  res.clearCookie(config.session.cookie, { path: '/' });
}

/** 当前密码复杂度策略（app_meta.pwd_policy，未配置时用默认规则） */
async function getPwdPolicy() {
  const raw = await repo.getMeta('pwd_policy');
  return pwdLib.parse(raw);
}

/** 按当前策略校验强度（用于新设 / 修改 / 重置密码，不用于登录） */
async function assertPassword(plain, username) {
  const policy = await getPwdPolicy();
  const err = pwdLib.check(String(plain == null ? '' : plain), policy, { username: username || '' });
  if (err) throw httpError(400, err);
}

/** 校验并规范化用户名；非法时抛 400 */
function assertUsername(raw) {
  const name = String(raw == null ? '' : raw).trim();
  if (!config.usernamePattern.test(name)) {
    throw httpError(400, '用户名需为 2-32 位，可用中英文、数字、下划线、点或短横线');
  }
  return name;
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || null,
    role: row.role === 'admin' ? 'admin' : 'member',
    status: row.status === 'disabled' ? 'disabled' : 'active',
    perms: permsLib.parse(row.perms)
  };
}

/** 注入 req.session / req.user（不强制登录） */
const loadSession = asyncRoute(async function (req, res, next) {
  const token = readCookie(req, config.session.cookie);
  req.sessionToken = token;
  req.user = null;
  req.session = null;
  if (token) {
    const row = await repo.findSession(token);
    if (row) {
      req.session = row;
      req.user = {
        id: row.user_id,
        username: row.username,
        role: row.role === 'admin' ? 'admin' : 'member',
        displayName: row.display_name || null,
        perms: permsLib.parse(row.perms)
      };
    }
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) {
    res.status(401).json({ ok: false, error: '登录已失效，请重新登录', code: 'UNAUTHED' });
    return;
  }
  next();
}

/** 仅管理员可用（用户管理相关） */
function requireAdmin(req, res, next) {
  if (!req.user) {
    res.status(401).json({ ok: false, error: '登录已失效，请重新登录', code: 'UNAUTHED' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ ok: false, error: '只有管理员可以执行这个操作', code: 'FORBIDDEN' });
    return;
  }
  next();
}

/* 登录状态：前端据此决定显示「设置管理员」还是「用户名 + 密码」 */
router.get('/status', asyncRoute(async function (req, res) {
  const total = await repo.countUsers();
  res.json({
    ok: true,
    hasUser: total > 0,
    userCount: total,
    authed: !!req.user,
    user: req.user ? {
      username: req.user.username,
      role: req.user.role,
      displayName: req.user.displayName,
      perms: req.user.perms
    } : null,
    username: req.user ? req.user.username : null,
    pwdPolicy: await getPwdPolicy(),
    version: config.app.version,
    build: config.app.build
  });
}));

/* 当前登录用户 */
router.get('/me', requireAuth, asyncRoute(async function (req, res) {
  const row = await repo.findUserById(req.user.id);
  res.json({ ok: true, user: publicUser(row) });
}));

/* 保存当前登录用户自己的菜单 / 按钮权限（每个用户独立，存 app_user.perms） */
router.patch('/me/perms', requireAuth, asyncRoute(async function (req, res) {
  const cleaned = permsLib.clean(req.body && req.body.perms);
  const n = permsLib.count(cleaned);
  await repo.updateUser(req.user.id, { perms: n ? cleaned : null });
  await repo.logChange(req.user.id, 'auth.perms', '隐藏 ' + n + ' 项', clientIp(req));
  res.json({ ok: true, perms: cleaned, permCount: n });
}));

/* 首次使用：创建第一个管理员账户 */
router.post('/setup', asyncRoute(async function (req, res) {
  const total = await repo.countUsers();
  if (total > 0) throw httpError(409, '账户已存在，请直接登录');

  const body = req.body || {};
  const username = assertUsername(body.username || 'admin');
  const pwd = String(body.password || '');
  await assertPassword(pwd, username);

  const created = await repo.createUser({
    username: username,
    password: pwd,
    role: 'admin',
    displayName: body.displayName ? String(body.displayName).slice(0, 64) : '管理员'
  });

  const session = await repo.createSession(created.id, {
    remember: true,
    ip: clientIp(req),
    ua: req.headers['user-agent']
  });
  await repo.touchLogin(created.id);
  await repo.logChange(created.id, 'auth.setup', '创建管理员 ' + username, clientIp(req));
  setSessionCookie(res, session);
  res.json({
    ok: true,
    authed: true,
    hasUser: true,
    username: created.username,
    user: { username: created.username, role: 'admin', displayName: created.displayName, perms: permsLib.empty() }
  });
}));

/* 登录：用户名 + 密码 */
router.post('/login', asyncRoute(async function (req, res) {
  checkLock(req);
  const total = await repo.countUsers();
  if (!total) throw httpError(409, '尚未创建账户，请先设置管理员');

  const body = req.body || {};
  const username = String(body.username || '').trim();
  const pwd = String(body.password || '');
  if (!username) throw httpError(400, '请输入用户名');
  if (!pwd) throw httpError(400, '请输入密码');
  // 登录不校验复杂度：启用更严格的规则后，历史旧密码仍可正常登录
  if (pwd.length > 128) throw httpError(400, '密码不正确');

  const user = await repo.findUserByUsername(username);
  const pass = user ? await repo.checkPassword(user, pwd) : false;
  if (!user || !pass) {
    noteFail(req);
    throw httpError(401, '用户名或密码不正确');
  }
  if (user.status === 'disabled') {
    await repo.logChange(user.id, 'auth.blocked', '账户已停用', clientIp(req));
    throw httpError(403, '该账户已被停用，请联系管理员');
  }

  clearFail(req);
  const session = await repo.createSession(user.id, {
    remember: !!body.remember,
    ip: clientIp(req),
    ua: req.headers['user-agent']
  });
  await repo.touchLogin(user.id);
  await repo.logChange(user.id, 'auth.login', 'remember=' + (!!body.remember), clientIp(req));
  setSessionCookie(res, session);
  res.json({
    ok: true,
    authed: true,
    hasUser: true,
    username: user.username,
    user: publicUser(user),
    remember: !!body.remember
  });
}));

/* 退出 */
router.post('/logout', asyncRoute(async function (req, res) {
  await repo.deleteSession(req.sessionToken);
  if (req.user) await repo.logChange(req.user.id, 'auth.logout', '', clientIp(req));
  clearSessionCookie(res);
  res.json({ ok: true, authed: false });
}));

/* 校验密码（解锁金额、二次确认用，不创建会话）：校验的是当前登录用户 */
router.post('/verify', requireAuth, asyncRoute(async function (req, res) {
  checkLock(req);
  const user = await repo.findUserById(req.user.id);
  if (!user) throw httpError(409, '账户不存在');
  const pass = await repo.checkPassword(user, String((req.body && req.body.password) || ''));
  if (!pass) {
    noteFail(req);
    throw httpError(401, '密码不正确，请重试');
  }
  clearFail(req);
  res.json({ ok: true });
}));

/* 修改自己的密码：需要已登录 + 原密码 */
router.post('/password', requireAuth, asyncRoute(async function (req, res) {
  const user = await repo.findUserById(req.user.id);
  if (!user) throw httpError(409, '账户不存在');
  const oldPwd = String((req.body && req.body.oldPassword) || '');
  const nextPwd = String((req.body && req.body.newPassword) || '');

  if (!(await repo.checkPassword(user, oldPwd))) throw httpError(401, '原密码不正确');
  await assertPassword(nextPwd, user.username);
  if (oldPwd === nextPwd) throw httpError(400, '新密码与原密码相同');

  await repo.updatePassword(user.id, nextPwd);
  const session = await repo.createSession(user.id, {
    remember: true,
    ip: clientIp(req),
    ua: req.headers['user-agent']
  });
  await repo.logChange(user.id, 'auth.password', '密码已更新', clientIp(req));
  setSessionCookie(res, session);
  res.json({ ok: true });
}));

module.exports = {
  router,
  requireAuth,
  requireAdmin,
  loadSession,
  clearSessionCookie,
  setSessionCookie,
  getPwdPolicy,
  assertPassword,
  assertUsername,
  publicUser
};
