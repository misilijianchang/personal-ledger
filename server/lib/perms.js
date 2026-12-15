'use strict';

/**
 * 菜单 / 按钮权限（按用户保存在 app_user.perms）：
 *   { "menus": { "cash": false }, "btns": { "btnImport": false } }
 * 约定：只记录被隐藏（false）的项；未出现即默认显示。
 * 工作台 home 与设置 settings 为锁定菜单，不可隐藏。
 */

const MENU_KEYS = ['home', 'calc', 'loans', 'cash', 'docs', 'calendar', 'settings'];
const LOCKED_MENUS = ['home', 'settings'];
const BTN_KEYS = [
  'btnSample', 'btnTemplate', 'btnImport', 'btnBackup', 'btnExportCsv',
  'btnLoanTemplate', 'btnLoanFromCalc', 'btnLoanImport',
  'btnCashReset', 'btnCashFillOpen',
  'calBulkOpen', 'btnSetPwd', 'btnLogout'
];

function empty() {
  return { menus: {}, btns: {} };
}

function truthyFalse(v) {
  return v === false || v === 0 || v === '0';
}

/** 规范化：只保留白名单内的 false 项，锁定菜单强制忽略 */
function clean(raw) {
  const out = empty();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  MENU_KEYS.forEach(function (key) {
    if (LOCKED_MENUS.indexOf(key) >= 0) return;
    const g = raw.menus;
    if (g && typeof g === 'object' && truthyFalse(g[key])) out.menus[key] = false;
  });
  BTN_KEYS.forEach(function (key) {
    const g = raw.btns;
    if (g && typeof g === 'object' && truthyFalse(g[key])) out.btns[key] = false;
  });
  return out;
}

/** 读取数据库 JSON 列（mysql2 可能返回对象、字符串或 null） */
function parse(raw) {
  if (!raw) return empty();
  if (typeof raw === 'string') {
    try { return clean(JSON.parse(raw)); } catch (e) { return empty(); }
  }
  return clean(raw);
}

function count(perms) {
  const p = parse(perms);
  return Object.keys(p.menus).length + Object.keys(p.btns).length;
}

module.exports = { MENU_KEYS, LOCKED_MENUS, BTN_KEYS, empty, clean, parse, count };
