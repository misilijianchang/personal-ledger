'use strict';

/**
 * 版本号工具：一次改版本，四处同步。
 *
 *   node scripts/version.js                 打印当前版本
 *   node scripts/version.js bump [patch]    递增版本（默认 patch，可传 minor / major）
 *   node scripts/version.js set 1.2.3       直接指定版本
 *   node scripts/version.js stamp           只刷新构建时间（打包前由 dist:win 自动调用）
 *
 * 改动位置：
 *   - package.json               version（桌面安装包文件名、App 内版本号都取它）
 *   - public/index.html          登录页静态兜底标签（真实值仍由 /api/health 动态覆盖）
 *   - ios/project.yml            MARKETING_VERSION + CURRENT_PROJECT_VERSION（每次 +1）
 *   - desktop/build-info.json    构建时间（打包时写进包内，托盘/关于/启动日志读取）
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PKG = path.join(ROOT, 'package.json');
const HTML = path.join(ROOT, 'public', 'index.html');
const IOS_YML = path.join(ROOT, 'ios', 'project.yml');
const BUILD_INFO = path.join(ROOT, 'desktop', 'build-info.json');

function readPkg() {
  return JSON.parse(fs.readFileSync(PKG, 'utf8'));
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** 本地时间 YYYY-MM-DD HH:mm，直接给人看 */
function nowLabel(date) {
  const d = date || new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function writeBuildStamp(version) {
  const info = { version: version, build: nowLabel() };
  fs.writeFileSync(BUILD_INFO, JSON.stringify(info, null, 2) + '\n', 'utf8');
  return info;
}

function parseSemver(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

function nextVersion(current, level) {
  const v = parseSemver(current);
  if (!v) throw new Error('package.json 里的版本号不是 x.y.z 格式：' + current);
  if (level === 'major') return (v.major + 1) + '.0.0';
  if (level === 'minor') return v.major + '.' + (v.minor + 1) + '.0';
  return v.major + '.' + v.minor + '.' + (v.patch + 1);
}

function syncLoginBadge(version) {
  if (!fs.existsSync(HTML)) return false;
  const text = fs.readFileSync(HTML, 'utf8');
  const next = text
    .replace(
      /(<span class="login-ver-tag" id="loginVer">)v?[^<]*(<\/span>)/,
      '$1v' + version + '$2'
    )
    .replace(
      /(<span class="upd-badge" id="updNow">)v?[^<]*(<\/span>)/,
      '$1v' + version + '$2'
    );
  if (next === text) return false;
  fs.writeFileSync(HTML, next, 'utf8');
  return true;
}

/** 静态资源带 ?v=版本号，避免浏览器 7 天强缓存导致改版后看到旧样式/脚本 */
function syncAssetVersion(version) {
  if (!fs.existsSync(HTML)) return false;
  const text = fs.readFileSync(HTML, 'utf8');
  const next = text.replace(
    /(\/assets\/(?:js\/boot\.js|js\/app\.js|css\/app\.css))(?:\?v=[^"']*)?/g,
    '$1?v=' + version
  );
  if (next === text) return false;
  fs.writeFileSync(HTML, next, 'utf8');
  return true;
}

function syncIosVersion(version) {
  if (!fs.existsSync(IOS_YML)) return false;
  const text = fs.readFileSync(IOS_YML, 'utf8');
  let next = text.replace(
    /(MARKETING_VERSION:\s*")[^"]*(")/,
    '$1' + version + '$2'
  );
  next = next.replace(
    /(CURRENT_PROJECT_VERSION:\s*")(\d+)(")/,
    function (all, a, num, b) { return a + (Number(num) + 1) + b; }
  );
  if (next === text) return false;
  fs.writeFileSync(IOS_YML, next, 'utf8');
  return true;
}

function applyVersion(next) {
  const pkg = readPkg();
  const old = pkg.version;
  pkg.version = next;
  fs.writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  const htmlChanged = syncLoginBadge(next);
  const assetChanged = syncAssetVersion(next);
  const iosChanged = syncIosVersion(next);
  const info = writeBuildStamp(next);
  console.log('版本 ' + old + ' → ' + next + '（构建 ' + info.build + '）');
  console.log('  package.json       已更新');
  console.log('  登录页兜底标签      ' + (htmlChanged ? '已同步' : '未找到标签，跳过'));
  console.log('  静态资源缓存版本    ' + (assetChanged ? '已同步 ?v=' + next : '已是最新'));
  console.log('  ios/project.yml     ' + (iosChanged ? '已同步（build 号 +1）' : '未找到版本字段，跳过'));
  return info;
}

const args = process.argv.slice(2);
const cmd = args[0] || 'show';

if (cmd === 'show') {
  const pkg = readPkg();
  console.log(pkg.version);
} else if (cmd === 'bump') {
  const level = args[1] || 'patch';
  if (!['major', 'minor', 'patch'].includes(level)) {
    console.error('bump 只支持 patch / minor / major，收到：' + level);
    process.exit(1);
  }
  const pkg = readPkg();
  applyVersion(nextVersion(pkg.version, level));
} else if (cmd === 'set') {
  const target = args[1];
  if (!parseSemver(target)) {
    console.error('用法：node scripts/version.js set 1.2.3');
    process.exit(1);
  }
  applyVersion(target);
} else if (cmd === 'stamp') {
  const pkg = readPkg();
  const info = writeBuildStamp(pkg.version);
  console.log('构建标记：v' + info.version + ' · ' + info.build);
} else {
  console.error('未知命令：' + cmd);
  process.exit(1);
}
