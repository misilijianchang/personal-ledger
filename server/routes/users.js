'use strict';

/**
 * 用户管理（仅管理员）
 *   GET    /api/users                 用户列表
 *   POST   /api/users                 新建用户
 *   PATCH  /api/users/:id             改角色 / 状态 / 显示名
 *   POST   /api/users/:id/password    重置密码
 *   DELETE /api/users/:id             删除用户（连同其台账与资料）
 *
 * 安全约束：
 *   - 不能停用或降级自己（避免把自己锁在门外）
 *   - 不能删除自己
 *   - 至少保留一个启用状态的管理员
 */

const express = require('express');
const repo = require('../repository');
const permsLib = require('../lib/perms');
const { asyncRoute, clientIp, httpError } = require('../lib/http');
const { requireAdmin, assertPassword, assertUsername } = require('./auth');

const router = express.Router();

router.use(requireAdmin);

function shape(row) {
  const perms = permsLib.parse(row.perms);
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || null,
    role: row.role === 'admin' ? 'admin' : 'member',
    status: row.status === 'disabled' ? 'disabled' : 'active',
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    loginCount: row.login_count,
    perms: perms,
    permCount: permsLib.count(perms),
    hasState: !!row.has_state,
    docs: Number(row.docs || 0),
    events: Number(row.events || 0),
    sessions: Number(row.sessions || 0)
  };
}

function parseId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, '用户 id 不正确');
  return id;
}

/* 列表 */
router.get('/', asyncRoute(async function (req, res) {
  const rows = await repo.listUsers();
  res.json({
    ok: true,
    me: { id: req.user.id, username: req.user.username, role: req.user.role },
    users: rows.map(shape)
  });
}));

/* 新建 */
router.post('/', asyncRoute(async function (req, res) {
  const body = req.body || {};
  const username = assertUsername(body.username);
  const pwd = String(body.password || '');
  await assertPassword(pwd, username);
  const role = body.role === 'admin' ? 'admin' : 'member';
  const displayName = body.displayName ? String(body.displayName).slice(0, 64) : null;

  const exists = await repo.findUserByUsername(username);
  if (exists) throw httpError(409, '用户名「' + username + '」已被占用');

  const created = await repo.createUser({
    username: username,
    password: pwd,
    role: role,
    displayName: displayName,
    createdBy: req.user.id
  });

  await repo.logChange(req.user.id, 'user.create',
    '新增 ' + username + '（' + (role === 'admin' ? '管理员' : '普通用户') + '）', clientIp(req));

  const row = await repo.findUserById(created.id);
  res.status(201).json({ ok: true, user: shape(row) });
}));

/* 改角色 / 状态 / 显示名 */
router.patch('/:id', asyncRoute(async function (req, res) {
  const id = parseId(req.params.id);
  const body = req.body || {};
  const target = await repo.findUserById(id);
  if (!target) throw httpError(404, '用户不存在');

  const isSelf = id === req.user.id;
  const patch = {};

  if (body.displayName !== undefined) {
    patch.displayName = body.displayName ? String(body.displayName).slice(0, 64) : null;
  }

  if (body.role !== undefined) {
    const role = body.role === 'admin' ? 'admin' : 'member';
    if (isSelf && role !== 'admin') throw httpError(400, '不能取消自己的管理员身份');
    if (target.role === 'admin' && role !== 'admin') {
      const admins = await repo.countAdmins();
      if (admins <= 1) throw httpError(400, '至少要保留一个管理员');
    }
    patch.role = role;
  }

  if (body.status !== undefined) {
    const status = body.status === 'disabled' ? 'disabled' : 'active';
    if (isSelf && status === 'disabled') throw httpError(400, '不能停用自己的账户');
    if (target.status === 'active' && status === 'disabled' && target.role === 'admin') {
      const admins = await repo.countAdmins();
      if (admins <= 1) throw httpError(400, '至少要保留一个启用的管理员');
    }
    patch.status = status;
    if (status === 'disabled') {
      // 立即踢掉该用户所有在线会话
      await repo.purgeSessionsOf(id);
    }
  }

  if (body.perms !== undefined) {
    patch.perms = permsLib.clean(body.perms);
  }

  if (!Object.keys(patch).length) throw httpError(400, '没有需要修改的内容');

  await repo.updateUser(id, patch);
  const logged = Object.assign({}, patch);
  if (logged.perms !== undefined) logged.perms = '隐藏 ' + permsLib.count(logged.perms) + ' 项';
  await repo.logChange(req.user.id, 'user.update',
    target.username + ' · ' + JSON.stringify(logged), clientIp(req));

  const row = await repo.findUserById(id);
  res.json({ ok: true, user: shape(row) });
}));

/* 重置密码 */
router.post('/:id/password', asyncRoute(async function (req, res) {
  const id = parseId(req.params.id);
  const target = await repo.findUserById(id);
  if (!target) throw httpError(404, '用户不存在');

  const pwd = String((req.body && req.body.password) || '');
  await assertPassword(pwd, target.username);

  await repo.updatePassword(id, pwd);   // 内部会清掉该用户所有会话
  await repo.logChange(req.user.id, 'user.password', '重置 ' + target.username + ' 的密码', clientIp(req));
  res.json({ ok: true, message: '已重置「' + target.username + '」的密码' });
}));

/* 删除 */
router.delete('/:id', asyncRoute(async function (req, res) {
  const id = parseId(req.params.id);
  if (id === req.user.id) throw httpError(400, '不能删除当前登录的账户');

  const target = await repo.findUserById(id);
  if (!target) throw httpError(404, '用户不存在');

  if (target.role === 'admin' && target.status === 'active') {
    const admins = await repo.countAdmins();
    if (admins <= 1) throw httpError(400, '至少要保留一个管理员');
  }

  await repo.deleteUser(id);
  await repo.logChange(req.user.id, 'user.delete', '删除 ' + target.username, clientIp(req));
  res.json({ ok: true, message: '已删除「' + target.username + '」及其台账数据' });
}));

module.exports = { router };
