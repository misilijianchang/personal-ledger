'use strict';

/** 体检：连接、表结构、数据量。npm run db:check */
const config = require('../server/config');
const db = require('../server/db');

(async function main() {
  const ok = await db.init();
  if (!ok) {
    console.error('✗ ' + db.lastErrorText());
    process.exit(1);
  }
  const info = await db.health();
  console.log('MySQL   ' + info.server + ' @ ' + config.db.host + ':' + config.db.port);
  console.log('数据库  ' + info.database + '（结构 v' + info.schemaVersion + '）');
  console.log('连接池  已分配 ' + info.pool.size + ' / 空闲 ' + info.pool.free);
  console.log('数据量  用户 ' + info.counts.users + ' · 资料 ' + info.counts.docs + ' · 日程 ' + info.counts.events);

  const [rows] = await db.getPool().query(
    'SELECT u.username, s.rev, s.payload_bytes, s.updated_at,' +
    ' (SELECT COUNT(*) FROM doc_item d WHERE d.user_id = u.id) AS docs,' +
    ' (SELECT COUNT(*) FROM calendar_event e WHERE e.user_id = u.id) AS events,' +
    ' (SELECT COUNT(*) FROM user_session x WHERE x.user_id = u.id AND x.expires_at > NOW()) AS live_sessions' +
    ' FROM app_user u LEFT JOIN ledger_state s ON s.user_id = u.id ORDER BY u.id'
  );
  if (rows.length) console.table(rows);
  else console.log('（还没有账户，打开网页设置访问密码即可创建）');
  await db.close();
})().catch(function (err) {
  console.error(err);
  process.exit(1);
});
