'use strict';

/** 初始化数据库：建库、建表、打印结果。npm run db:init */
const config = require('../server/config');
const db = require('../server/db');

(async function main() {
  console.log('目标：mysql://' + config.db.user + '@' + config.db.host + ':' + config.db.port + '/' + config.db.database);
  const ok = await db.init();
  if (!ok) {
    console.error('✗ 初始化失败：' + db.lastErrorText());
    console.error('  请确认 MySQL 已启动、账号密码正确（修改 .env 后重试）。');
    process.exit(1);
  }
  const pool = db.getPool();
  const [tables] = await pool.query(
    'SELECT TABLE_NAME AS t, TABLE_ROWS AS r FROM information_schema.TABLES' +
    ' WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
    [config.db.database]
  );
  const info = await db.health();
  console.log('✓ 已连接 MySQL ' + info.server + '（结构版本 v' + info.schemaVersion + '）');
  console.log('  数据表：' + tables.map(function (x) { return x.t; }).join(', '));
  await db.close();
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
