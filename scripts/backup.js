'use strict';

/**
 * 备份命令行：
 *   npm run db:backup              立即备份一份
 *   npm run db:backup:list         查看已有备份
 *   node scripts/backup.js restore <文件名> --yes   从备份恢复（会覆盖当前数据）
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('../server/config');
const backup = require('../server/lib/backup');
const { findBinary } = require('../server/lib/mysql-bin');

const command = (process.argv[2] || 'run').toLowerCase();

function kb(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MB';
}

function fmtTime(date) {
  const p = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate()) +
    ' ' + p(date.getHours()) + ':' + p(date.getMinutes()) + ':' + p(date.getSeconds());
}

function printTarget() {
  console.log('数据库  ' + config.db.user + '@' + config.db.host + ':' + config.db.port + '/' + config.db.database);
  console.log('备份目录 ' + config.backup.dir + '（保留最近 ' + config.backup.keep + ' 份）');
}

async function doBackup() {
  printTarget();
  console.log('正在导出…');
  const result = await backup.runBackup('cli');
  console.log('✓ 备份完成 ' + result.file);
  console.log('  大小 ' + kb(result.size) + ' · 耗时 ' + result.ms + 'ms' + (result.removed ? ' · 清理旧备份 ' + result.removed + ' 份' : ''));
  console.log('  路径 ' + result.path);
}

function doList() {
  printTarget();
  const list = backup.listBackups();
  if (!list.length) {
    console.log('（还没有备份，运行 npm run db:backup 生成第一份）');
    return;
  }
  console.log('');
  console.table(list.map(function (item, i) {
    return { '#': i + 1, 文件: item.file, 大小: kb(item.size), 时间: fmtTime(item.mtime) };
  }));
  console.log('共 ' + list.length + ' 份，合计 ' + kb(list.reduce(function (s, x) { return s + x.size; }, 0)));
}

function doRestore(args) {
  const name = args[0];
  const confirmed = args.indexOf('--yes') >= 0;
  if (!name) {
    console.error('用法：node scripts/backup.js restore <文件名> --yes');
    console.error('可用文件：');
    backup.listBackups().slice(0, 10).forEach(function (x) { console.error('  ' + x.file); });
    process.exit(1);
  }
  const full = path.isAbsolute(name) ? name : path.join(config.backup.dir, name);
  if (!fs.existsSync(full)) {
    console.error('找不到备份文件：' + full);
    process.exit(1);
  }
  if (!confirmed) {
    console.error('这会用备份覆盖当前数据库 ' + config.db.database + '，不可撤销。');
    console.error('确认无误请追加 --yes：node scripts/backup.js restore ' + path.basename(full) + ' --yes');
    process.exit(1);
  }

  const client = findBinary('mysql');
  if (!client) {
    console.error('没有找到 mysql 客户端，无法恢复。');
    process.exit(1);
  }
  const env = Object.assign({}, process.env);
  if (config.db.password) env.MYSQL_PWD = config.db.password;

  console.log('正在从 ' + path.basename(full) + ' 恢复…');
  const child = spawn(client, [
    '--no-defaults',
    '-h', config.db.host,
    '-P', String(config.db.port),
    '-u', config.db.user
  ], { env: env, stdio: ['pipe', 'inherit', 'inherit'] });

  fs.createReadStream(full).pipe(child.stdin);

  child.on('close', function (code) {
    if (code === 0) {
      console.log('✓ 恢复完成，重启服务后生效');
      process.exit(0);
    }
    console.error('✗ 恢复失败（mysql 退出码 ' + code + '）');
    process.exit(1);
  });
}

(async function main() {
  if (command === 'list' || command === 'ls') return doList();
  if (command === 'restore') return doRestore(process.argv.slice(3));
  if (command === 'run' || command === 'backup') return doBackup();
  console.error('未知命令：' + command + '（可用：run / list / restore）');
  process.exit(1);
})().catch(function (err) {
  console.error('✗ ' + (err && err.message ? err.message : err));
  process.exit(1);
});
