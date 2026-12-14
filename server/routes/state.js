'use strict';

const express = require('express');
const repo = require('../repository');
const { asyncRoute, clientIp, httpError } = require('../lib/http');
const { requireAuth } = require('./auth');

const router = express.Router();

router.use(requireAuth);

/* 读取整份台账（含资料与日程） */
router.get('/', asyncRoute(async function (req, res) {
  const doc = await repo.getStateDoc(req.user.id);
  res.json({
    ok: true,
    rev: doc.rev,
    savedAt: doc.savedAt,
    hasState: !!doc.state,
    state: doc.state,
    counts: { docs: doc.docs.docs.length, testDocs: doc.docs.testDocs.length, envs: doc.docs.envs.length, events: doc.events.length }
  });
}));

/* 保存整份台账（前端防抖调用，整份覆盖） */
router.put('/', asyncRoute(async function (req, res) {
  const payload = req.body && req.body.state;
  if (!payload) throw httpError(400, '缺少 state 字段');
  const result = await repo.saveStateDoc(req.user.id, payload, { ip: clientIp(req) });
  res.json(Object.assign({ ok: true }, result));
}));

/* 服务端导出：直接从数据库组装备份包，与客户端一键备份格式兼容 */
router.get('/export', asyncRoute(async function (req, res) {
  const doc = await repo.getStateDoc(req.user.id);
  const stamp = new Date().toISOString().slice(0, 10);
  const pkg = {
    app: 'personal-ledger',
    schema: 2,
    source: 'mysql',
    rev: doc.rev,
    savedAt: doc.savedAt,
    data: doc.state || {}
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ledger-backup-' + stamp + '.json"');
  res.send(JSON.stringify(pkg, null, 2));
}));

/* 存储概况（设置页展示） */
router.get('/stats', asyncRoute(async function (req, res) {
  const doc = await repo.getStateDoc(req.user.id);
  const counts = await repo.stats(req.user.id);
  res.json({
    ok: true,
    rev: doc.rev,
    savedAt: doc.savedAt,
    size: JSON.stringify(doc.state || {}).length,
    counts
  });
}));

module.exports = { router };
