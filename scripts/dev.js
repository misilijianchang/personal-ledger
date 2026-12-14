'use strict';

/**
 * 开发环境一键启动：npm run dev
 *
 *   1. 探测 .env 里配置的 MySQL 是否可连
 *   2. 连不上就在项目内 .data/mysql 起一个独立 MySQL 实例（首次会自动初始化）
 *   3. 应用启动后正常访问；Ctrl+C 退出时一并关闭这个实例
 *
 * 只用项目自己的数据目录，不读系统 my.ini，也不改动系统的 MySQL 服务。
 * 若已经有可用的 MySQL，本脚本只做探测，直接把应用挂上去。
 */

const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const config = require('../server/config');
const { findMysqld, findBinary } = require('../server/lib/mysql-bin');

const HOST = config.db.host;
const PORT = config.db.port;
const DATA_DIR = path.join(config.dataHome, '.data', 'mysql');
const LOG_FILE = path.join(config.dataHome, '.data', 'mysql.err.log');

let mysqlProc = null;
let shuttingDown = false;

function log(message) {
  console.log('[dev] ' + message);
}

/* ---------------------------------------------------------------- 探测端口 */

function probe(host, port, timeout) {
  return new Promise(function (resolve) {
    const sock = net.connect({ host, port });
    let settled = false;
    function finish(ok) {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(ok);
    }
    sock.setTimeout(timeout || 800);
    sock.once('connect', function () { finish(true); });
    sock.once('timeout', function () { finish(false); });
    sock.once('error', function () { finish(false); });
  });
}

function waitPort(host, port, ms) {
  const deadline = Date.now() + ms;
  return new Promise(function (resolve, reject) {
    (function tick() {
      probe(host, port, 500).then(function (ok) {
        if (ok) return resolve(true);
        if (Date.now() > deadline) return reject(new Error('等待 MySQL 就绪超时（' + ms + 'ms）'));
        setTimeout(tick, 400);
      });
    })();
  });
}

/* ------------------------------------------------------------ 初始化与启动 */

function initialize(mysqld) {
  const basedir = path.dirname(path.dirname(mysqld));
  log('首次运行，正在初始化本地数据目录：' + DATA_DIR);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const result = spawnSync(
    mysqld,
    ['--no-defaults', '--initialize-insecure', '--basedir=' + basedir, '--datadir=' + DATA_DIR],
    { encoding: 'utf8', timeout: 180000 }
  );
  if (result.status !== 0) {
    const detail = (result.stderr || '') + (result.stdout || '');
    throw new Error('初始化 MySQL 失败：\n' + detail.trim());
  }
  log('数据目录初始化完成');
}

function startMysql(mysqld) {
  const basedir = path.dirname(path.dirname(mysqld));
  if (!fs.existsSync(mysqld) || !fs.existsSync(path.join(DATA_DIR, 'mysql'))) {
    throw new Error('数据目录不完整，请删除 .data/mysql 后重试');
  }
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });

  const args = [
    '--no-defaults',
    '--basedir=' + basedir,
    '--datadir=' + DATA_DIR,
    '--port=' + PORT,
    '--bind-address=127.0.0.1',
    '--mysqlx=0',
    '--skip-log-bin',
    '--log-error=' + LOG_FILE
  ];

  log('启动本地 MySQL 实例（' + HOST + ':' + PORT + '）…');
  mysqlProc = spawn(mysqld, args, { stdio: 'ignore' });

  mysqlProc.on('error', function (err) {
    console.error('[dev] MySQL 启动失败：' + err.message);
    process.exit(1);
  });

  mysqlProc.on('exit', function (code) {
    const wasRunning = mysqlProc !== null;
    mysqlProc = null;
    if (!shuttingDown && wasRunning) {
      console.error('[dev] MySQL 进程意外退出（code ' + code + '），见日志：' + LOG_FILE);
      process.exit(1);
    }
  });
}

function stopMysql() {
  if (!mysqlProc) return;
  shuttingDown = true;
  const proc = mysqlProc;
  mysqlProc = null;

  const mysqladmin = findBinary('mysqladmin');
  if (mysqladmin) {
    try {
      spawnSync(mysqladmin, ['--no-defaults', '-h', HOST, '-P', String(PORT), '-u', config.db.user, 'shutdown'], {
        timeout: 8000,
        stdio: 'ignore'
      });
    } catch (err) { /* 忽略，下面兜底 */ }
  }
  try { proc.kill(); } catch (err) { /* 已退出 */ }
}

/* -------------------------------------------------------------------- 主流程 */

(async function main() {
  const alive = await probe(HOST, PORT);
  if (alive) {
    log('检测到 MySQL 已在 ' + HOST + ':' + PORT + ' 运行，直接使用');
  } else {
    const mysqld = findMysqld();
    if (!mysqld) {
      console.error('[dev] 没有找到 mysqld。请安装 MySQL，或在 .env 里把 DB_HOST / DB_PORT 指向已有实例。');
      process.exit(1);
    }
    if (!fs.existsSync(path.join(DATA_DIR, 'mysql'))) {
      initialize(mysqld);
    }
    startMysql(mysqld);
    await waitPort(HOST, PORT, 90000);
    log('MySQL 已就绪（数据目录 ' + DATA_DIR + '）');
  }

  process.on('exit', stopMysql);
  process.on('SIGINT', function () { process.exit(0); });
  process.on('SIGTERM', function () { process.exit(0); });

  /* 桌面壳（Electron）退出时会发这条消息，先优雅关掉 MySQL 再退 */
  if (process.send) {
    process.on('message', function (msg) {
      if (msg !== 'shutdown') return;
      log('收到关闭指令，正在停止本地 MySQL…');
      stopMysql();
      process.exit(0);
    });
  }

  require('../server/index.js');
})().catch(function (err) {
  console.error('[dev] ' + (err && err.message ? err.message : err));
  stopMysql();
  process.exit(1);
});
