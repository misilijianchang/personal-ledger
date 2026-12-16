'use strict';

/**
 * 等本地服务就绪后自动打开浏览器（由项目根目录 start.bat 调用）。
 *
 *   node scripts/open-when-ready.js [页面地址] [健康检查地址]
 *
 * 只用 Node 自带 http 轮询 127.0.0.1，不走系统代理；
 * 超时没起来就不打开，避免弹出空白页。
 */

const http = require('http');
const { spawn } = require('child_process');

const pageUrl = process.argv[2] || 'http://127.0.0.1:3000/';
const healthUrl = process.argv[3] || pageUrl.replace(/\/+$/, '') + '/api/health';
const WAIT_MS = 180000; // 首次初始化 MySQL 可能较慢，最多等 3 分钟

function openBrowser(target) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', target], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [target], { stdio: 'ignore', detached: true }).unref();
    } else {
      spawn('xdg-open', [target], { stdio: 'ignore', detached: true }).unref();
    }
  } catch (e) {
    /* 打不开浏览器不影响服务本身 */
  }
  setTimeout(function () { process.exit(0); }, 300);
}

function probe() {
  return new Promise(function (resolve) {
    let done = false;
    const finish = function (ok) {
      if (done) return;
      done = true;
      resolve(ok);
    };
    const req = http.get(healthUrl, function (res) {
      res.resume();
      finish(res.statusCode === 200);
    });
    req.setTimeout(1500, function () { req.destroy(); finish(false); });
    req.on('error', function () { finish(false); });
  });
}

const deadline = Date.now() + WAIT_MS;

(async function poll() {
  while (Date.now() < deadline) {
    if (await probe()) {
      openBrowser(pageUrl);
      return;
    }
    await new Promise(function (r) { setTimeout(r, 800); });
  }
  process.exit(0);
})();
