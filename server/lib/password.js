'use strict';

/**
 * 密码复杂度策略（保存在 app_meta.pwd_policy，JSON 字符串）：
 *   preset: legacy | standard | strong | custom
 *   minLen / maxLen: 4-64
 *   digitOnly: 只允许数字（兼容旧版 4-8 位数字密码）
 *   lower / upper / digit / symbol: 必须包含的字符类别
 *
 * 规则只作用于「新设 / 修改 / 重置」密码；登录时不校验复杂度，
 * 这样启用更严格规则后，已有的旧密码仍然可以正常登录。
 */

const PRESETS = {
  legacy: {
    preset: 'legacy', minLen: 4, maxLen: 8,
    digitOnly: true, lower: false, upper: false, digit: false, symbol: false
  },
  standard: {
    preset: 'standard', minLen: 8, maxLen: 32,
    digitOnly: false, lower: true, upper: false, digit: true, symbol: false
  },
  strong: {
    preset: 'strong', minLen: 10, maxLen: 32,
    digitOnly: false, lower: true, upper: true, digit: true, symbol: true
  }
};

const DEFAULT_PRESET = 'standard';

function copy(p) {
  return {
    preset: p.preset,
    minLen: p.minLen,
    maxLen: p.maxLen,
    digitOnly: !!p.digitOnly,
    lower: !!p.lower,
    upper: !!p.upper,
    digit: !!p.digit,
    symbol: !!p.symbol
  };
}

function defaultPolicy() {
  return copy(PRESETS[DEFAULT_PRESET]);
}

function presets() {
  return {
    legacy: copy(PRESETS.legacy),
    standard: copy(PRESETS.standard),
    strong: copy(PRESETS.strong)
  };
}

function clampInt(v, lo, hi, dflt) {
  const n = Math.round(Number(v));
  if (!isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

/** 规范化任意输入为合法策略；预设名优先，否则按自定义字段处理 */
function clean(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const preset = String(o.preset || '').toLowerCase();
  if (PRESETS[preset]) return copy(PRESETS[preset]);

  const base = PRESETS.standard;
  const minLen = clampInt(o.minLen, 4, 64, base.minLen);
  const maxLen = Math.max(minLen, clampInt(o.maxLen, 4, 64, Math.max(base.maxLen, minLen)));
  const digitOnly = !!o.digitOnly;
  return {
    preset: 'custom',
    minLen: minLen,
    maxLen: maxLen,
    digitOnly: digitOnly,
    lower: digitOnly ? false : (o.lower !== undefined ? !!o.lower : base.lower),
    upper: digitOnly ? false : !!o.upper,
    digit: digitOnly ? false : (o.digit !== undefined ? !!o.digit : base.digit),
    symbol: digitOnly ? false : !!o.symbol
  };
}

function parse(rawJson) {
  if (!rawJson) return defaultPolicy();
  try {
    const v = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    if (!v || typeof v !== 'object' || !v.preset) return defaultPolicy();
    return clean(v);
  } catch (err) {
    return defaultPolicy();
  }
}

/** 中文规则说明，用于界面展示与错误提示 */
function ruleText(policy) {
  const p = clean(policy);
  if (p.digitOnly) return p.minLen + '-' + p.maxLen + ' 位纯数字';
  const parts = ['至少 ' + p.minLen + ' 位'];
  if (p.maxLen < 32) parts.push('最多 ' + p.maxLen + ' 位');
  const req = [];
  if (p.lower) req.push('小写字母');
  if (p.upper) req.push('大写字母');
  if (p.digit) req.push('数字');
  if (p.symbol) req.push('特殊字符');
  if (req.length) parts.push('需包含' + req.join('、'));
  return parts.join('，');
}

/**
 * 按策略校验密码；通过返回空字符串，否则返回可直接提示给用户的中文说明。
 * opts.username 用于阻止「密码与用户名相同」。
 */
function check(plain, policy, opts) {
  const p = clean(policy);
  const s = String(plain == null ? '' : plain);
  if (!s) return '请输入密码';
  if (s.length < p.minLen) return '密码至少需要 ' + p.minLen + ' 位（当前 ' + s.length + ' 位）';
  if (s.length > p.maxLen) return '密码最多 ' + p.maxLen + ' 位';
  if (/\s/.test(s)) return '密码不能包含空格';

  if (p.digitOnly) {
    if (!/^\d+$/.test(s)) return '按当前规则，密码只能包含数字（' + p.minLen + '-' + p.maxLen + ' 位）';
  } else {
    if (p.lower && !/[a-z]/.test(s)) return '密码需要包含小写字母（a-z）';
    if (p.upper && !/[A-Z]/.test(s)) return '密码需要包含大写字母（A-Z）';
    if (p.digit && !/[0-9]/.test(s)) return '密码需要包含数字（0-9）';
    if (p.symbol && !/[^A-Za-z0-9]/.test(s)) return '密码需要包含特殊字符（如 !@#$% 等）';
  }

  if (s.length >= 4) {
    let same = true;
    for (let i = 1; i < s.length; i++) {
      if (s.charAt(i) !== s.charAt(0)) { same = false; break; }
    }
    if (same) return '密码不能全部是相同字符';
  }
  const name = opts && opts.username ? String(opts.username).trim() : '';
  if (name && s.toLowerCase() === name.toLowerCase()) return '密码不能与用户名相同';
  return '';
}

module.exports = {
  PRESETS,
  DEFAULT_PRESET,
  defaultPolicy,
  presets,
  clean,
  parse,
  ruleText,
  check
};
