'use strict';

/**
 * 电脑端桌面壳（Electron）。
 *
 * 思路：不重写业务，把现有的 Express + 本地 MySQL 作为一个子进程拉起来，
 * 窗口只负责显示 127.0.0.1 上的页面。这样命令行版和桌面版共用同一套代码与数据。
 *
 *   - 端口每次动态挑一个空闲的，避免和 `npm run dev` 的 3000 抢
 *   - 数据目录放 userData（安装目录是只读的，不能往程序目录写库）
 *   - 关窗口=收到托盘，托盘菜单里才能真正退出；退出时先优雅停 MySQL 再杀进程
 */

const electron = require('electron');

/* 某些环境（比如被 ELECTRON_RUN_AS_NODE=1 影响）会把 Electron 当纯 Node 跑，
   此时 require('electron') 只有路径字符串，直接崩在解构上。给个明白的提示。 */
if (!electron || !electron.app) {
  console.error(
    '[启动失败] 当前进程不是 Electron 主进程。\n' +
    '如果环境里设置了 ELECTRON_RUN_AS_NODE=1，请先清除它再启动：\n' +
    '  set ELECTRON_RUN_AS_NODE=   （Windows cmd）\n' +
    '  unset ELECTRON_RUN_AS_NODE （bash）'
  );
  process.exit(1);
}

const { app, BrowserWindow, Tray, Menu, shell, dialog, nativeImage, ipcMain } = electron;
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');

/* ------------------------------------------------------------------ 路径 */

// 必须先定名字再取路径：userData 目录名就是应用名
app.setName('资金台账');
app.setAppUserModelId('com.ljc.ledger.desktop');

// asar 关闭时 __dirname = <resources>/app/desktop；开发时 = <项目>/desktop
const APP_ROOT = path.join(__dirname, '..');
const USER_DATA = app.getPath('userData');

/**
 * 数据目录：默认放 userData（干净安装时自建一份空库）。
 * 但很多人之前用命令行走过，数据在项目目录的 .data/mysql 里；
 * 只要在 userData/config.json 写 {"ledgerHome": "项目绝对路径"}，
 * 桌面版就用同一份库，不会出现"数据不见了"。
 *
 * 同一个 config.json 还可以写 "githubToken"（只读 fine-grained 令牌）：
 * 仓库保持私有时，用它让「设置 → 版本与更新」能查询 GitHub Release 并自动下载。
 */
function readUserConfig() {
  const file = path.join(USER_DATA, 'config.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    return cfg && typeof cfg === 'object' ? cfg : {};
  } catch (e) {
    return {};
  }
}

const USER_CONFIG = readUserConfig();

function resolveDataHome(cfg) {
  const home = cfg && typeof cfg.ledgerHome === 'string' ? cfg.ledgerHome.trim() : '';
  if (home) {
    const abs = path.resolve(home);
    if (fs.existsSync(abs)) return abs;
  }
  return USER_DATA;
}

const DATA_HOME = resolveDataHome(USER_CONFIG);
const GITHUB_TOKEN = typeof USER_CONFIG.githubToken === 'string' ? USER_CONFIG.githubToken.trim() : '';
const REPO_OWNER = 'misilijianchang';
const REPO_NAME = 'personal-ledger';
const RELEASES_URL = 'https://github.com/' + REPO_OWNER + '/' + REPO_NAME + '/releases';
const LOG_DIR = path.join(USER_DATA, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'server.log');
const ICON_ICO = path.join(__dirname, 'icon.ico');
const ICON_PNG = path.join(APP_ROOT, 'public', 'assets', 'icons', 'icon-192.png');

/* 版本号取 package.json（打包时由 electron-builder 写入），构建时间取 scripts/version.js 生成的标记 */
const APP_VERSION = app.getVersion();
const BUILD_INFO = (function () {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'build-info.json'), 'utf8')) || {};
  } catch (e) {
    return {};
  }
})();
const BUILD_LABEL = typeof BUILD_INFO.build === 'string' ? BUILD_INFO.build : '';

const BRAND = '#c3412a';

/* ------------------------------------------------------------------ 状态 */

let win = null;
let tray = null;
let child = null;
let serverPort = 0;
let quitting = false;
let starting = false;

/* ------------------------------------------------------------------ 工具 */

function ensureDirs() {
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch (e) { /* 忽略 */ }
}

function log(message) {
  const line = '[' + new Date().toISOString() + '] ' + message.replace(/\s+$/, '') + '\n';
  try { fs.appendFileSync(LOG_FILE, line); } catch (e) { /* 忽略 */ }
}

/** 记录日志并在超过 2MB 时轮转一份，避免无限增长 */
function rotateLog() {
  try {
    const st = fs.statSync(LOG_FILE);
    if (st.size > 2 * 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.1');
  } catch (e) { /* 文件不存在 */ }
}

function freePort() {
  return new Promise(function (resolve, reject) {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', function () {
      const port = srv.address().port;
      srv.close(function () { resolve(port); });
    });
  });
}

function healthOnce(port) {
  return new Promise(function (resolve) {
    const req = http.get({
      host: '127.0.0.1',
      port: port,
      path: '/api/health',
      timeout: 2000
    }, function (res) {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', function (c) { body += c; });
      res.on('end', function () {
        try { resolve(JSON.parse(body)); } catch (e) { resolve(null); }
      });
    });
    req.on('timeout', function () { req.destroy(); resolve(null); });
    req.on('error', function () { resolve(null); });
  });
}

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

/* -------------------------------------------------------------- 子进程 */

function startServer() {
  if (child) return Promise.resolve();

  starting = true;
  return freePort().then(function (port) {
    serverPort = port;
    const env = Object.assign({}, process.env, {
      ELECTRON_RUN_AS_NODE: '1',
      LEDGER_HOME: DATA_HOME,
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      APP_VERSION: APP_VERSION,
      APP_BUILD: BUILD_LABEL
    });
    // 子进程是本机回环通信，别让它继承系统的 http 代理
    ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']
      .forEach(function (k) { delete env[k]; });
    if (GITHUB_TOKEN) env.GITHUB_TOKEN = GITHUB_TOKEN;
    else delete env.GITHUB_TOKEN;
    env.NO_PROXY = '127.0.0.1,localhost';
    env.no_proxy = env.NO_PROXY;

    rotateLog();
    log('启动服务，端口 ' + port + '，版本 v' + APP_VERSION + (BUILD_LABEL ? '（' + BUILD_LABEL + '）' : '')
      + '，程序目录 ' + APP_ROOT + '，数据目录 ' + DATA_HOME);

    child = spawn(process.execPath, [path.join(APP_ROOT, 'scripts', 'dev.js')], {
      cwd: APP_ROOT,
      env: env,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true
    });

    child.stdout.on('data', function (d) { log('[out] ' + String(d)); });
    child.stderr.on('data', function (d) { log('[err] ' + String(d)); });

    child.on('exit', function (code, signal) {
      const wasQuitting = quitting;
      child = null;
      starting = false;
      log('服务进程退出 code=' + code + ' signal=' + signal);
      if (!wasQuitting) {
        dialog.showMessageBox({
          type: 'error',
          title: '服务意外退出',
          message: '内置服务已停止（退出码 ' + code + '）',
          detail: '日志：' + LOG_FILE + '\n\n常见原因：MySQL 端口 3306 被占用，或未安装 MySQL 8。',
          buttons: ['重试', '打开日志', '退出'],
          defaultId: 0,
          cancelId: 2
        }).then(function (r) {
          if (r.response === 0) {
            boot();
          } else if (r.response === 1) {
            shell.openPath(LOG_FILE);
          } else {
            quitApp();
          }
        });
      }
    });

    return waitForHealth(port);
  }).finally(function () { starting = false; });
}

function waitForHealth(port) {
  const deadline = Date.now() + 180000;
  return (function tick() {
    return healthOnce(port).then(function (info) {
      if (info && info.ok) {
        log('服务就绪');
        return true;
      }
      if (Date.now() > deadline) throw new Error('服务启动超时');
      return sleep(600).then(tick);
    });
  })();
}

function stopServer() {
  if (!child) return Promise.resolve();
  const proc = child;
  return new Promise(function (resolve) {
    let done = false;
    const finish = function () {
      if (done) return;
      done = true;
      resolve();
    };

    proc.once('exit', finish);

    // 走 IPC 让 dev.js 先 mysqladmin shutdown，再退出；比直接 kill 安全
    try {
      proc.send('shutdown');
    } catch (e) {
      try { proc.kill(); } catch (e2) { /* 已退出 */ }
    }

    setTimeout(function () {
      if (!done) {
        log('优雅关闭超时，强制结束');
        try { proc.kill(); } catch (e) { /* 忽略 */ }
        finish();
      }
    }, 12000);
  });
}

/* ------------------------------------------------------------ 应用内更新 */

const UPDATE_ALLOWED_HOST = /(^|\.)github\.com$|(^|\.)githubusercontent\.com$/i;
// 直连 github.com 在部分网络（尤其国内）会 ETIMEDOUT：除直连外还会走
// ① GitHub API 资产通道（api.github.com → release-assets.githubusercontent.com）
// ② 以下第三方加速镜像（只接原下载地址、不带任何令牌），逐条回退直到成功。
// 注意：只收录实测会真实回传安装包（MZ 头）的镜像；gh-proxy.net / gitproxy.click 等会跳到广告站，切勿加入。
const UPDATE_MIRRORS = [
  'https://gh-proxy.org/',
  'https://gh-proxy.com/',
  'https://ghfile.geekertao.top/'
];
const UPDATE_MIRROR_HOST = /(^|\.)(gh-proxy\.org|gh-proxy\.com|geekertao\.top)$/i;
const UPDATE_API_ASSET = /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/releases\/assets\/\d+$/i;
const UPDATE_CONNECT_TIMEOUT = 8000;   // 建连 + 等响应头的上限，避免死等 30 秒
const UPDATE_IDLE_TIMEOUT = 45000;     // 开始传输后允许的最长停顿
let lastDownload = null;

function isAllowedUpdateHost(host) {
  return UPDATE_ALLOWED_HOST.test(host) || UPDATE_MIRROR_HOST.test(host);
}

function sendUpdateStatus(data) {
  try {
    if (win && !win.isDestroyed()) win.webContents.send('update:status', data);
  } catch (e) { /* 窗口已关闭 */ }
}

function isPortableRun() {
  return !!process.env.PORTABLE_EXECUTABLE_DIR;
}

/** 读取 CHANGELOG.md 的第一条（当前版本）用于「关于」弹窗 */
function latestChangelogText() {
  try {
    const text = fs.readFileSync(path.join(APP_ROOT, 'CHANGELOG.md'), 'utf8');
    const lines = text.split(/\r?\n/);
    const out = [];
    let started = false;
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i].trim();
      if (/^##\s+/.test(s)) {
        if (started) break;
        started = true;
        out.push(s.replace(/^##\s+/, ''));
        continue;
      }
      if (started && s && !/^>\s?/.test(s)) out.push('  ' + s.replace(/^[-*]\s+/, '· '));
    }
    return out.join('\n');
  } catch (e) {
    return '';
  }
}

function downloadToFile(url, dest, depth, onProgress) {
  return new Promise(function (resolve, reject) {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error('下载地址格式不正确')); }
    if (u.protocol !== 'https:' || !isAllowedUpdateHost(u.hostname)) {
      return reject(new Error('仅允许从 GitHub 下载更新'));
    }
    const apiHost = /(^|\.)api\.github\.com$/i.test(u.hostname);
    const headers = { 'User-Agent': 'personal-ledger-desktop' };
    // 令牌只发给 github.com / api.github.com；镜像与跳转后的对象存储使用签名地址，都不带 Authorization
    if (GITHUB_TOKEN && /(^|\.)github\.com$/i.test(u.hostname)) {
      headers.Authorization = 'Bearer ' + GITHUB_TOKEN;
    }
    // API 资产地址必须显式要二进制流，否则 GitHub 返回的是资产 JSON 元数据
    if (apiHost) headers.Accept = 'application/octet-stream';
    let phase = 'connect';
    const req = https.get({
      hostname: u.hostname,
      port: 443,
      path: u.pathname + u.search,
      headers: headers,
      timeout: UPDATE_CONNECT_TIMEOUT
    }, function (res) {
      const code = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].indexOf(code) >= 0) {
        res.resume();
        const loc = res.headers.location;
        if (!loc) return reject(new Error('下载跳转缺少地址'));
        if (depth >= 5) return reject(new Error('下载跳转次数过多'));
        let next;
        try { next = new URL(loc, url).toString(); } catch (e) { return reject(new Error('下载跳转地址不正确')); }
        downloadToFile(next, dest, depth + 1, onProgress).then(resolve, reject);
        return;
      }
      if (code === 401 || code === 403 || code === 404) {
        res.resume();
        const err = new Error('下载被拒绝（HTTP ' + code + '），可能是仓库为私有且未配置有效令牌');
        // 直连 GitHub 明确 404：资源确实不存在，换线路也没用；API/镜像的 404 仍继续尝试后续线路
        err.permanent = code === 404 && depth === 0 && u.hostname.toLowerCase() === 'github.com';
        return reject(err);
      }
      if (code !== 200) {
        res.resume();
        return reject(new Error('下载失败（HTTP ' + code + '）'));
      }
      if (apiHost && /json/i.test(String(res.headers['content-type'] || ''))) {
        res.resume();
        return reject(new Error('GitHub API 未返回安装包（可能需要有效令牌或已触发限流）'));
      }
      phase = 'transfer';
      req.setTimeout(UPDATE_IDLE_TIMEOUT);
      const total = Number(res.headers['content-length'] || 0);
      let got = 0;
      let lastTick = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', function (chunk) {
        got += chunk.length;
        const now = Date.now();
        if (onProgress && (now - lastTick > 200 || got === total)) {
          lastTick = now;
          onProgress(got, total);
        }
      });
      res.on('error', function (err) { out.destroy(); reject(err); });
      out.on('error', function (err) { res.destroy(); reject(err); });
      out.on('finish', function () {
        out.close(function () {
          if (total && got !== total) return reject(new Error('安装包不完整（' + got + '/' + total + ' 字节）'));
          if (onProgress) onProgress(got, total || got);
          resolve({ file: dest, size: got });
        });
      });
      res.pipe(out);
    });
    req.on('timeout', function () {
      req.destroy(new Error(phase === 'connect'
        ? '连接 GitHub 超时（' + Math.round(UPDATE_CONNECT_TIMEOUT / 1000) + ' 秒无响应）'
        : '下载超时（传输停顿超过 ' + Math.round(UPDATE_IDLE_TIMEOUT / 1000) + ' 秒）'));
    });
    req.on('error', function (err) { reject(err); });
  });
}

/** 直连 → API 资产通道 → 各加速镜像，依次尝试直到下载完成；返回首个成功的文件信息 */
async function downloadWithFallback(url, dest, onProgress, apiUrl) {
  const list = [{ url: url, label: 'GitHub 直连' }];
  if (UPDATE_API_ASSET.test(String(apiUrl || ''))) {
    list.push({ url: apiUrl, label: 'GitHub API 通道' });
  }
  UPDATE_MIRRORS.forEach(function (prefix, i) {
    list.push({ url: prefix + url, label: '加速线路 ' + (i + 1) });
  });

  const failed = [];
  let firstErr = null;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (e) { /* 忽略 */ }
    log('下载线路 ' + (i + 1) + '/' + list.length + '（' + c.label + '）');
    try {
      const r = await downloadToFile(c.url, dest, 0, onProgress);
      if (i > 0) log('已通过' + c.label + '完成下载');
      return r;
    } catch (err) {
      if (!firstErr) firstErr = err;
      const msg = err.message || String(err);
      failed.push(c.label + '：' + msg);
      log('线路失败（' + c.label + '）：' + msg);
      if (err.permanent) break;
    }
  }
  try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (e) { /* 忽略 */ }
  const firstMsg = firstErr ? (firstErr.message || String(firstErr)) : '未知错误';
  const tried = failed.length;
  const e = new Error(tried > 1
    ? '直连与 ' + (tried - 1) + ' 条备用线路均下载失败（' + firstMsg + '）'
    : firstMsg);
  e.detail = failed.join('；');
  throw e;
}

ipcMain.handle('update:download', async function (event, payload) {
  if (!app.isPackaged) throw new Error('开发模式不支持应用内更新');
  if (isPortableRun()) throw new Error('便携版不支持应用内自动安装，请从发布页下载新版本');
  const p = payload && typeof payload === 'object' ? payload : {};
  const url = String(p.url || '');
  let name = String(p.name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  if (!name) name = '资金台账-' + String(p.version || 'update') + '-setup.exe';
  if (!/\.exe$/i.test(name)) throw new Error('更新包不是 Windows 安装程序');
  if (!/^https:\/\//i.test(url)) throw new Error('更新地址不正确');

  const dir = path.join(app.getPath('temp'), 'ledger-update');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* 已存在 */ }
  const dest = path.join(dir, name);
  try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (e) { /* 忽略 */ }

  log('开始下载更新包 ' + name + ' ← ' + url.replace(/token=[^&]+/gi, 'token=***'));
  sendUpdateStatus({ phase: 'download', got: 0, total: Number(p.size) || 0, name: name });
  let result;
  try {
    result = await downloadWithFallback(url, dest, function (got, total) {
      sendUpdateStatus({ phase: 'download', got: got, total: total, name: name });
    }, String(p.apiUrl || ''));
  } catch (err) {
    log('下载更新包失败：' + (err.message || err) + (err.detail ? '（明细：' + err.detail + '）' : ''));
    sendUpdateStatus({ phase: 'error', message: err.message || '下载失败' });
    throw err;
  }
  lastDownload = { file: result.file, name: name, version: String(p.version || '') };
  log('更新包下载完成 ' + result.file + '（' + Math.round(result.size / 1024) + 'KB）');
  return { ok: true, file: result.file, name: name, size: result.size };
});

ipcMain.handle('update:install', async function () {
  if (!lastDownload || !fs.existsSync(lastDownload.file)) throw new Error('安装包不存在，请先重新下载');
  if (isPortableRun()) throw new Error('便携版不支持应用内自动安装');
  const installer = lastDownload.file;
  sendUpdateStatus({ phase: 'install' });
  log('准备安装更新：先停止内置服务');
  await stopServer();
  try {
    // electron-builder NSIS：/S 静默安装，--force-run 安装完成后自动启动新版
    const proc = spawn(installer, ['/S', '--force-run'], { detached: true, stdio: 'ignore' });
    proc.unref();
    log('已启动更新安装程序：' + installer);
  } catch (err) {
    log('启动更新安装程序失败：' + (err.message || err));
    throw new Error('启动安装程序失败：' + (err.message || err));
  }
  quitting = true;
  setTimeout(function () {
    if (tray) { try { tray.destroy(); } catch (e) { /* 忽略 */ } tray = null; }
    app.quit();
  }, 600);
  return { ok: true };
});

/* ---------------------------------------------------------------- 窗口 */

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** 托盘「检查更新」：打开主窗口并切到设置页 */
function openSettingsInWindow() {
  if (!win) return;
  try {
    win.webContents.executeJavaScript(
      "(function(){var b=document.querySelector('[data-page=\"settings\"]');if(b)b.click();})()"
    ).catch(function () { /* 页面还没加载完，忽略 */ });
  } catch (e) { /* 忽略 */ }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: '#faf5f1',
    title: '个人资金台账管家 v' + APP_VERSION,
    icon: fs.existsSync(ICON_ICO) ? ICON_ICO : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: [
        '--ledger-version=' + APP_VERSION,
        '--ledger-build=' + BUILD_LABEL,
        '--ledger-portable=' + (process.env.PORTABLE_EXECUTABLE_DIR ? '1' : '0')
      ],
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });

  Menu.setApplicationMenu(null);
  win.setMenuBarVisibility(false);

  // 页面加载后会用自己的 <title> 覆盖窗口标题，这里拦下来，让标题始终带版本号
  win.on('page-title-updated', function (e) { e.preventDefault(); });

  // 页面里的外链走系统浏览器，不在壳里开新窗口
  win.webContents.setWindowOpenHandler(function (detail) {
    if (/^https?:/i.test(detail.url)) shell.openExternal(detail.url);
    return { action: 'deny' };
  });

  win.webContents.on('before-input-event', function (event, input) {
    // F12 打开调试、Ctrl+R 刷新，方便排查
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    } else if (input.control && input.key.toLowerCase() === 'r') {
      win.webContents.reload();
      event.preventDefault();
    }
  });

  win.once('ready-to-show', function () { win.show(); });

  win.on('close', function (e) {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    notifyMinimizedOnce();
  });

  win.loadURL(splashUrl());
  return win;
}

let notifiedMinimize = false;
function notifyMinimizedOnce() {
  if (notifiedMinimize || !tray) return;
  notifiedMinimize = true;
  try {
    tray.displayBalloon({
      title: '仍在后台运行',
      content: '窗口已收进托盘，双击托盘图标可重新打开；要彻底退出请用托盘菜单。',
      iconType: 'info'
    });
  } catch (e) { /* 部分系统不支持气泡 */ }
}

function splashUrl() {
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>'
    + 'html,body{height:100%;margin:0}body{display:flex;align-items:center;justify-content:center;'
    + 'background:#faf5f1;font-family:-apple-system,"Microsoft YaHei",sans-serif;color:#2b2320}'
    + '.b{text-align:center}.m{width:84px;height:84px;border-radius:26px;margin:0 auto 18px;'
    + 'background:linear-gradient(140deg,#a13921,#672c1e);color:#fff;font-size:40px;font-weight:600;'
    + 'display:flex;align-items:center;justify-content:center}'
    + 'h1{font-size:17px;font-weight:500;margin:0 0 8px}p{font-size:13px;color:#8e7f75;margin:0}'
    + '.v{font-size:12px;color:#b3a49a;margin-top:12px;letter-spacing:.04em}'
    + '</style></head><body><div class="b"><div class="m">资</div>'
    + '<h1>个人资金台账管家</h1><p>正在启动本地服务与数据库…</p>'
    + '<p class="v">v' + APP_VERSION + '</p></div></body></html>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

/* ---------------------------------------------------------------- 托盘 */

function showAbout() {
  const logText = latestChangelogText();
  dialog.showMessageBox({
    type: 'info',
    title: '关于资金台账',
    message: '个人资金台账管家 v' + APP_VERSION,
    detail: '构建时间：' + (BUILD_LABEL || '开发模式') +
      '\n数据目录：' + DATA_HOME +
      '\n日志文件：' + LOG_FILE +
      '\nGitHub：https://github.com/' + REPO_OWNER + '/' + REPO_NAME +
      '\n版本号每次打包自动递增（npm run release:win）。' +
      (logText ? '\n\n本次更新内容（' + logText.split('\n')[0] + '）：\n' + logText.split('\n').slice(1).join('\n') : ''),
    buttons: ['知道了']
  });
}

function createTray() {
  let image = null;
  try {
    image = nativeImage.createFromPath(ICON_PNG).resize({ width: 16, height: 16 });
  } catch (e) { /* 图标缺失就退化 */ }
  try {
    tray = new Tray(image && !image.isEmpty() ? image : undefined);
  } catch (e) {
    tray = null;
    return;
  }
  tray.setToolTip('个人资金台账管家 v' + APP_VERSION);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开主界面', click: showWindow },
    { label: '在浏览器中打开', click: function () { if (serverPort) shell.openExternal('http://127.0.0.1:' + serverPort); } },
    { type: 'separator' },
    { label: '重启内置服务', click: function () { restart(); } },
    { label: '打开数据目录', click: function () { shell.openPath(DATA_HOME); } },
    { label: '打开备份目录', click: function () { shell.openPath(path.join(DATA_HOME, 'backups')); } },
    { label: '查看服务日志', click: function () { shell.openPath(LOG_FILE); } },
    { type: 'separator' },
    { label: '检查更新（设置页）', click: function () { showWindow(); openSettingsInWindow(); } },
    { label: 'GitHub 发布页', click: function () { shell.openExternal(RELEASES_URL); } },
    { type: 'separator' },
    { label: '关于资金台账 v' + APP_VERSION, click: showAbout },
    { label: '退出', click: function () { quitApp(); } }
  ]));
  tray.on('double-click', showWindow);
  tray.on('click', showWindow);
}

/* ---------------------------------------------------------------- 启动 */

async function boot() {
  if (starting) return;
  try {
    await startServer();
    if (win && !win.isDestroyed()) {
      await win.loadURL('http://127.0.0.1:' + serverPort);
    }
  } catch (err) {
    log('启动失败：' + (err && err.message));
    const r = await dialog.showMessageBox({
      type: 'error',
      title: '启动失败',
      message: '内置服务没能起来',
      detail: String((err && err.message) || err) + '\n\n日志：' + LOG_FILE
        + '\n\n排查：确认已安装 MySQL 8（需要在 PATH 或 C:\\Program Files\\MySQL 下），'
        + '并且 3306 端口没有被别的程序占用。',
      buttons: ['重试', '打开日志', '退出'],
      defaultId: 0,
      cancelId: 2
    });
    if (r.response === 0) return boot();
    if (r.response === 1) shell.openPath(LOG_FILE);
    quitApp();
  }
}

async function restart() {
  if (starting) return;
  await stopServer();
  await boot();
}

function quitApp() {
  quitting = true;
  stopServer().then(function () {
    if (tray) { tray.destroy(); tray = null; }
    app.quit();
  });
}

/* -------------------------------------------------------------- 生命周期 */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', function () { showWindow(); });

  app.on('before-quit', function () { quitting = true; });

  app.whenReady().then(function () {
    ensureDirs();
    createWindow();
    createTray();
    boot();
  });

  app.on('window-all-closed', function () {
    // 关窗口不退出（托盘常驻）；真要退出走托盘菜单
    if (quitting) app.quit();
  });

  app.on('activate', function () { showWindow(); });
}
