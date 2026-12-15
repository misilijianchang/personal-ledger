'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

/** 极简 .env 解析：KEY=VALUE，忽略 # 注释与空行，不覆盖已存在的环境变量 */
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  text.split(/\r?\n/).forEach((line) => {
    const s = line.trim();
    if (!s || s.startsWith('#')) return;
    const eq = s.indexOf('=');
    if (eq < 1) return;
    const key = s.slice(0, eq).trim();
    let val = s.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  });
}

loadEnvFile(path.join(ROOT, '.env'));
loadEnvFile(path.join(ROOT, '.env.local'));

const bool = (v, dflt) => (v === undefined || v === '' ? dflt : /^(1|true|yes|on)$/i.test(String(v)));

/**
 * 可写数据目录。命令行版就是项目根目录；
 * 桌面版（Electron）安装目录是只读的，会把 LEDGER_HOME 指到用户数据目录。
 */
const DATA_HOME = process.env.LEDGER_HOME ? path.resolve(process.env.LEDGER_HOME) : ROOT;

/* 应用版本：取 package.json 的 version，可用 APP_VERSION 覆盖 */
const pkg = (function () {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  } catch (err) {
    return {};
  }
})();

/* 构建时间：取关键源码里最近一次修改的时间，改完代码自动更新 */
function latestSourceTime() {
  const files = [
    'package.json',
    'server/index.js',
    'server/config.js',
    'server/repository.js',
    'server/routes/auth.js',
    'server/routes/users.js',
    'server/routes/state.js',
    'server/routes/app.js',
    'server/lib/update.js',
    'CHANGELOG.md',
    'public/index.html',
    'public/assets/js/app.js',
    'public/assets/css/app.css'
  ];
  let latest = 0;
  files.forEach(function (name) {
    try {
      const m = fs.statSync(path.join(ROOT, name)).mtimeMs;
      if (m > latest) latest = m;
    } catch (err) { /* 文件不存在就跳过 */ }
  });
  if (!latest) return '';
  const d = new Date(latest);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

const config = {
  root: ROOT,
  dataHome: DATA_HOME,
  env: process.env.NODE_ENV || 'development',

  app: {
    name: pkg.name || 'personal-ledger',
    version: process.env.APP_VERSION || pkg.version || '0.0.0',
    build: process.env.APP_BUILD || latestSourceTime()
  },
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  publicDir: path.join(ROOT, 'public'),
  schemaFile: path.join(ROOT, 'sql', 'schema.sql'),

  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'personal_ledger',
    connectionLimit: Number(process.env.DB_POOL || 8),
    timezone: 'local'
  },

  session: {
    cookie: process.env.SESSION_COOKIE || 'wb_lid',
    rememberDays: Number(process.env.SESSION_REMEMBER_DAYS || 7),
    idleHours: Number(process.env.SESSION_IDLE_HOURS || 12),
    secure: bool(process.env.SESSION_SECURE, false)
  },

  /* mysqldump 自动备份 */
  backup: {
    enabled: bool(process.env.BACKUP_ENABLED, true),
    dir: process.env.BACKUP_DIR || path.join(DATA_HOME, 'backups'),
    keep: Math.max(1, Number(process.env.BACKUP_KEEP || 14)),
    time: /^\d{1,2}:\d{2}$/.test(String(process.env.BACKUP_TIME || '')) ? process.env.BACKUP_TIME : '03:00'
  },

  limits: {
    jsonBytes: '4mb',
    maxDocs: 400,
    maxEvents: 800,
    loginFails: 5,
    loginLockMs: 60 * 1000
  },

  passwordPattern: /^\d{4,8}$/,
  /* 用户名：2-32 位，中英文、数字、下划线、点、短横线 */
  usernamePattern: /^[A-Za-z0-9_\u4e00-\u9fa5.-]{2,32}$/,

  /* GitHub 仓库：更新检查与发布页下载（私有仓库可在 .env 配置只读令牌 GITHUB_TOKEN，可选） */
  github: {
    owner: process.env.GITHUB_OWNER || 'misilijianchang',
    repo: process.env.GITHUB_REPO || 'personal-ledger',
    token: (process.env.GITHUB_TOKEN || process.env.LEDGER_GITHUB_TOKEN || '').trim()
  }
};

config.isProd = config.env === 'production';

module.exports = config;
