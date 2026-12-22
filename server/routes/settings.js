'use strict';

/**
 * 系统设置（目前只有密码复杂度策略）：
 *   GET /api/settings/password   读取当前策略（登录用户均可读，用于提示与校验）
 *   PUT /api/settings/password   保存策略（仅管理员）
 */

const express = require('express');
const repo = require('../repository');
const pwdLib = require('../lib/password');
const { asyncRoute, clientIp, httpError } = require('../lib/http');
const { requireAuth, requireAdmin, getPwdPolicy } = require('./auth');

const router = express.Router();

router.get('/password', requireAuth, asyncRoute(async function (req, res) {
  const policy = await getPwdPolicy();
  res.json({
    ok: true,
    policy: policy,
    rule: pwdLib.ruleText(policy),
    presets: pwdLib.presets()
  });
}));

router.put('/password', requireAdmin, asyncRoute(async function (req, res) {
  const body = req.body || {};
  const raw = body.policy && typeof body.policy === 'object' ? body.policy : body;
  // 必须显式给出 preset，避免误把空对象存成「宽松」策略
  if (!raw || !raw.preset) throw httpError(400, '缺少密码策略 preset');

  const policy = pwdLib.clean(raw);
  await repo.setMeta('pwd_policy', JSON.stringify(policy));
  const rule = pwdLib.ruleText(policy);
  await repo.logChange(req.user.id, 'settings.pwd_policy', rule, clientIp(req));
  res.json({ ok: true, policy: policy, rule: rule });
}));

module.exports = { router };
