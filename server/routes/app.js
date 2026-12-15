'use strict';

const express = require('express');
const update = require('../lib/update');
const { requireAuth } = require('./auth');
const { asyncRoute } = require('../lib/http');

const router = express.Router();

router.use(requireAuth);

/* 版本信息、更新日志、GitHub 最新发布检查 */
router.get('/update', asyncRoute(async function (req, res) {
  const info = await update.getUpdateInfo({ refresh: req.query.refresh === '1' });
  res.json(Object.assign({ ok: true }, info));
}));

module.exports = { router };
