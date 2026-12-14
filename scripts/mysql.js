'use strict';

/**
 * 数据库命令行入口：
 *   npm run db:shell                     进入交互模式（自动带上 .env 里的连接参数）
 *   npm run db:shell -- "show tables"    执行单条 SQL 后退出
 *   npm run db:shell -- "select * from app_user limit 5"
 */

const net = require('net');
const { spawn } = require('child_process');
const config = require('../server/config');
const { findBinary } = require('../server/lib/mysql-bin');

function probe(host, port, timeout) {
  return new Promise(function (resolve) {
    const sock = net.connect({ host: host, port: port });
    let done = false;
    const finish = function (ok) { if (!done) { done = true; sock.destroy(); resolve(ok); } };
    sock.setTimeout(timeout || 900);
    sock.once('connect', function () { finish(true); });
    sock.once('timeout', function () { finish(false); });
    sock.once('error', function () { finish(false); });
  });
}

(async function main() {
  const client = findBinary('mysql');
  if (!client) {
    console.error('没有找到 mysql 客户端。');
    console.error('请在 .env 里设置 MYSQL_BIN_DIR 指向 MySQL 的 bin 目录，例如：');
    console.error('  MYSQL_BIN_DIR=C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin');
    process.exit(1);
  }

  const alive = await probe(config.db.host, config.db.port);
  if (!alive) {
    console.error('连不上 MySQL（' + config.db.host + ':' + config.db.port + '）。');
    console.error('数据库是跟着服务一起启动的，先在项目目录执行：npm run dev');
    process.exit(1);
  }

  const env = Object.assign({}, process.env);
  if (config.db.password) env.MYSQL_PWD = config.db.password;

  const sql = process.argv.slice(2).join(' ').trim();
  const args = [
    '--no-defaults',
    '--default-character-set=utf8mb4',
    '-h', config.db.host,
    '-P', String(config.db.port),
    '-u', config.db.user,
    config.db.database
  ];

  if (sql) {
    args.push('-e', sql);
  } else {
    console.log('已连接 ' + config.db.database + ' @ ' + config.db.host + ':' + config.db.port +
      '（输入 exit 或 Ctrl+C 退出）');
    args.push('-t');
  }

  const child = spawn(client, args, { env: env, stdio: 'inherit' });
  child.on('close', function (code) { process.exit(code || 0); });
})().catch(function (err) {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
