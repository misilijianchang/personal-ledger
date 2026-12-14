'use strict';

/**
 * 生成 Windows 用的 .ico（单一 256×256 PNG 条目，Vista 之后均支持）。
 * 源图用 PWA 的 icon-512.png，避免再引入图像库。
 *
 *   node desktop/make-icon.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'public', 'assets', 'icons', 'icon-512.png');
const OUT = path.join(__dirname, 'icon.ico');

function buildIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);      // reserved
  header.writeUInt16LE(1, 2);      // type: icon
  header.writeUInt16LE(1, 4);      // 1 entry

  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0);          // width 0 = 256
  entry.writeUInt8(0, 1);          // height 0 = 256
  entry.writeUInt8(0, 2);          // palette
  entry.writeUInt8(0, 3);          // reserved
  entry.writeUInt16LE(1, 4);       // planes
  entry.writeUInt16LE(32, 6);      // bit count
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(6 + 16, 12); // offset

  return Buffer.concat([header, entry, png]);
}

const png = fs.readFileSync(SRC);
fs.writeFileSync(OUT, buildIco(png));
console.log('已生成 ' + OUT + '（' + png.length + ' 字节 PNG 内嵌）');
