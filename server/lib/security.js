'use strict';

const crypto = require('crypto');

/**
 * 访问密码使用 scrypt 加盐哈希，数据库只保存 salt 与 hash。
 * 密码复杂度由 server/lib/password.js 统一校验（默认至少 8 位、含小写字母和数字），因此这里额外提高了 scrypt 代价参数。
 */
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024
  }).toString('hex');
  return { algo: 'scrypt', salt, hash };
}

function verifyPassword(plain, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  let calc;
  try {
    calc = crypto.scryptSync(String(plain), stored.salt, SCRYPT.keylen, {
      N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024
    }).toString('hex');
  } catch (err) {
    return false;
  }
  const a = Buffer.from(calc, 'hex');
  const b = Buffer.from(stored.hash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** 会话令牌：32 字节随机数，仅数据库保存，浏览器只拿到 HttpOnly Cookie */
function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = { hashPassword, verifyPassword, newToken };
