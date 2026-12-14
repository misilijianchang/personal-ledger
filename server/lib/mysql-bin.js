'use strict';

/**
 * 定位 MySQL 命令行工具（mysqld / mysqldump / mysqladmin）。
 * 查找顺序：.env 的 MYSQL_BIN_DIR → PATH → 常见安装目录。
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const INSTALL_ROOTS = ['C:\\Program Files\\MySQL', 'C:\\Program Files (x86)\\MySQL'];

function exeName(name) {
  return process.platform === 'win32' ? name + '.exe' : name;
}

function fromPath(exe) {
  const tool = process.platform === 'win32' ? 'where' : 'which';
  const result = spawnSync(tool, [exe], { encoding: 'utf8' });
  if (result.status === 0 && result.stdout && result.stdout.trim()) {
    return result.stdout.trim().split(/\r?\n/)[0].trim();
  }
  return null;
}

function collectBinDirs() {
  const dirs = [];
  if (process.env.MYSQL_BIN_DIR) dirs.push(process.env.MYSQL_BIN_DIR);

  INSTALL_ROOTS.forEach(function (root) {
    if (!fs.existsSync(root)) return;
    let children = [];
    try { children = fs.readdirSync(root); } catch (err) { children = []; }
    children.forEach(function (name) {
      const dir = path.join(root, name, 'bin');
      if (fs.existsSync(dir)) dirs.push(dir);
    });
  });

  ['/usr/local/mysql/bin', '/usr/bin', '/usr/sbin'].forEach(function (dir) {
    if (fs.existsSync(dir)) dirs.push(dir);
  });
  return dirs;
}

function findBinary(name) {
  const exe = exeName(name);

  if (process.env.MYSQL_BIN_DIR) {
    const direct = path.join(process.env.MYSQL_BIN_DIR, exe);
    if (fs.existsSync(direct)) return direct;
  }

  const inPath = fromPath(exe);
  if (inPath && fs.existsSync(inPath)) return inPath;

  const dirs = collectBinDirs();
  for (let i = 0; i < dirs.length; i++) {
    const candidate = path.join(dirs[i], exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function findMysqld() {
  return findBinary('mysqld');
}

module.exports = { findBinary, findMysqld };
