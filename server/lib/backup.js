'use strict';

/**
 * mysqldump 备份：
 *   - runBackup()  立即导出一份，写完校验大小，按保留份数清理旧文件
 *   - startScheduler() 每天 BACKUP_TIME 之后自动跑一次（当天已备份则跳过）
 *   - listBackups() 按时间倒序列出 backups/*.sql
 *
 * 用 --single-transaction 做一致性快照，不锁表，服务运行中也能安全备份。
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const config = require('../config');
const { findBinary } = require('./mysql-bin');

let running = false;
let timer = null;
let lastResult = null;

function pad(n) {
  return String(n).padStart(2, '0');
}

function stamp(date) {
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) +
    '-' + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function ensureDir() {
  fs.mkdirSync(config.backup.dir, { recursive: true });
}

function listBackups() {
  ensureDir();
  let names = [];
  try { names = fs.readdirSync(config.backup.dir); } catch (err) { return []; }
  return names
    .filter(function (name) { return /\.sql$/i.test(name); })
    .map(function (name) {
      const full = path.join(config.backup.dir, name);
      let stat;
      try { stat = fs.statSync(full); } catch (err) { return null; }
      if (!stat.isFile()) return null;
      return { file: name, path: full, size: stat.size, mtime: stat.mtime };
    })
    .filter(Boolean)
    .sort(function (a, b) { return b.mtime - a.mtime; });
}

function prune(keep) {
  const all = listBackups();
  const drop = all.slice(Math.max(1, keep));
  let removed = 0;
  drop.forEach(function (item) {
    try { fs.unlinkSync(item.path); removed++; } catch (err) { /* 忽略单个删除失败 */ }
  });
  return removed;
}

/**
 * 执行一次备份。返回 { ok, file, path, size, ms, removed, at }
 */
function runBackup(reason) {
  return new Promise(function (resolve, reject) {
    if (running) return reject(new Error('已有一份备份正在进行中'));

    const dump = findBinary('mysqldump');
    if (!dump) {
      return reject(new Error('没有找到 mysqldump：请把 MySQL 的 bin 目录加入 PATH，或在 .env 里设置 MYSQL_BIN_DIR'));
    }

    ensureDir();
    /* 同一秒内重复触发时追加序号，避免覆盖已有备份 */
    const base = config.db.database + '-' + stamp(new Date());
    let name = base + '.sql';
    let target = path.join(config.backup.dir, name);
    let seq = 2;
    while (fs.existsSync(target)) {
      name = base + '-' + seq + '.sql';
      target = path.join(config.backup.dir, name);
      seq++;
    }
    const args = [
      '--no-defaults',
      '--single-transaction',
      '--quick',
      '--no-tablespaces',
      '--routines',
      '--triggers',
      '--default-character-set=utf8mb4',
      '--databases', config.db.database,
      '-h', config.db.host,
      '-P', String(config.db.port),
      '-u', config.db.user
    ];

    const env = Object.assign({}, process.env);
    if (config.db.password) env.MYSQL_PWD = config.db.password;

    running = true;
    const started = Date.now();
    const out = fs.createWriteStream(target);
    const child = spawn(dump, args, { env: env, stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    let childDone = false;
    let outDone = false;
    let exitCode = null;

    function cleanup() {
      try { fs.unlinkSync(target); } catch (err) { /* 文件可能不存在 */ }
    }

    function finish() {
      running = false;
      if (exitCode !== 0) {
        const detail = stderr.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);
        cleanup();
        return reject(new Error('mysqldump 退出码 ' + exitCode + (detail ? '：' + detail : '')));
      }
      let size = 0;
      try { size = fs.statSync(target).size; } catch (err) { size = 0; }
      if (!size) {
        cleanup();
        return reject(new Error('备份文件为空，请检查数据库账号权限'));
      }
      const removed = prune(config.backup.keep);
      lastResult = {
        ok: true,
        file: name,
        path: target,
        size: size,
        ms: Date.now() - started,
        removed: removed,
        at: new Date(),
        reason: reason || 'manual'
      };
      resolve(lastResult);
    }

    child.stderr.on('data', function (chunk) { stderr += chunk.toString(); });
    child.stdout.pipe(out);

    child.on('error', function (err) {
      running = false;
      cleanup();
      reject(new Error('无法启动 mysqldump：' + err.message));
    });

    out.on('error', function (err) {
      running = false;
      try { child.kill(); } catch (e) { /* 已结束 */ }
      cleanup();
      reject(new Error('写入备份文件失败：' + err.message));
    });

    child.on('close', function (code) {
      childDone = true;
      exitCode = code;
      if (outDone) finish();
    });

    out.on('close', function () {
      outDone = true;
      if (childDone) finish();
    });
  });
}

function parseTargetTime() {
  const parts = String(config.backup.time).split(':');
  return { h: Number(parts[0]), m: Number(parts[1]) };
}

/** 今天是否已经有备份（用于当天去重） */
function backedUpToday() {
  const list = listBackups();
  if (!list.length) return false;
  return sameDay(list[0].mtime, new Date());
}

/**
 * 每天到点后自动备份一次；服务在目标时间之后才启动时，启动当天会补跑一次。
 * 返回调度器（可 unref，不阻塞进程退出）。
 */
function startScheduler(onDone) {
  if (!config.backup.enabled) return null;
  const target = parseTargetTime();

  const tick = async function () {
    try {
      const now = new Date();
      const due = now.getHours() * 60 + now.getMinutes() >= target.h * 60 + target.m;
      if (!due) return;
      if (backedUpToday()) return;
      const result = await runBackup('scheduled');
      console.log('[backup] 自动备份完成：' + result.file + '（' + Math.round(result.size / 1024) + 'KB，' +
        result.ms + 'ms' + (result.removed ? '，清理旧备份 ' + result.removed + ' 份' : '') + '）');
      if (typeof onDone === 'function') onDone(result);
    } catch (err) {
      console.error('[backup] 自动备份失败：' + (err && err.message ? err.message : err));
    }
  };

  setTimeout(tick, 15000).unref();
  timer = setInterval(tick, 60 * 1000);
  timer.unref();
  return timer;
}

function stopScheduler() {
  if (timer) { clearInterval(timer); timer = null; }
}

module.exports = {
  runBackup,
  listBackups,
  prune,
  startScheduler,
  stopScheduler,
  backedUpToday,
  lastResult: function () { return lastResult; },
  isRunning: function () { return running; }
};
