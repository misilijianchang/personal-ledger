'use strict';

const path = require('path');
const express = require('express');
const config = require('./config');
const db = require('./db');

const authRoutes = require('./routes/auth');
const stateRoutes = require('./routes/state');
const usersRoutes = require('./routes/users');
const appRoutes = require('./routes/app');
const settingsRoutes = require('./routes/settings');
const backup = require('./lib/backup');
const repo = require('./repository');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', true);

app.use(express.json({ limit: config.limits.jsonBytes }));

/* 简单访问日志（只记 API，避免静态资源刷屏） */
app.use('/api', function (req, res, next) {
  const started = Date.now();
  res.on('finish', function () {
    if (req.path === '/health') return;
    console.log(
      '[api] ' + req.method + ' ' + req.originalUrl + ' -> ' + res.statusCode + ' (' + (Date.now() - started) + 'ms)'
    );
  });
  next();
});

/* 健康检查：不需要登录，用于确认 Node 与 MySQL 都活着 */
app.get('/api/health', async function (req, res) {
  if (!db.isReady()) await db.ensureReady();
  const info = await db.health();
  res.status(info.ok ? 200 : 503).json({
    ok: info.ok,
    uptime: Math.round(process.uptime()),
    node: process.version,
    env: config.env,
    app: { name: config.app.name, version: config.app.version, build: config.app.build },
    db: info
  });
});

/* 数据库没连上时，所有业务接口统一 503，并给出可操作的提示 */
app.use('/api', async function (req, res, next) {
  if (db.isReady()) return next();
  const ok = await db.ensureReady();
  if (ok) return next();
  res.status(503).json({
    ok: false,
    code: 'DB_DOWN',
    error: '数据库未连接（' + db.lastErrorText() + '）',
    hint: '确认 MySQL 已启动（Linux: systemctl status mysql / mysqld；Windows: net start MySQL80），并核对 .env 里的 DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME'
  });
});

app.use('/api', authRoutes.loadSession);   // 解析会话 Cookie，注入 req.user
app.use('/api/auth', authRoutes.router);
app.use('/api/state', stateRoutes.router);
app.use('/api/users', usersRoutes.router);
app.use('/api/app', appRoutes.router);
app.use('/api/settings', settingsRoutes.router);

app.use('/api', function (req, res) {
  res.status(404).json({ ok: false, error: '接口不存在：' + req.method + ' ' + req.originalUrl });
});

/* 静态资源 */
app.use('/assets', express.static(path.join(config.publicDir, 'assets'), { maxAge: '7d', etag: true }));
app.use(express.static(config.publicDir, { etag: true, maxAge: 0 }));

app.get('*', function (req, res) {
  res.sendFile(path.join(config.publicDir, 'index.html'));
});

/* 统一错误处理 */
const DB_ERROR_CODES = [
  'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET',
  'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_SEQUENCE_TIMEOUT',
  'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ER_CON_COUNT_ERROR'
];

app.use(function (err, req, res, next) {  // eslint-disable-line no-unused-vars
  if (err && err.type === 'entity.too.large') {
    res.status(413).json({ ok: false, error: '请求体过大，请减少导入内容' });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ ok: false, error: 'JSON 格式不正确' });
    return;
  }
  if (err && DB_ERROR_CODES.indexOf(err.code) >= 0) {
    db.markDown(err);
    console.error('[db]', err.code, err.message);
    res.status(503).json({
      ok: false,
      code: 'DB_DOWN',
      error: '数据库连接中断（' + db.errorText(err) + '）',
      hint: '确认 MySQL 服务仍在运行；恢复后 10 秒内自动重连，无需重启 node 服务'
    });
    return;
  }
  const status = err && err.status ? err.status : 500;
  if (status >= 500) console.error('[error]', err);
  res.status(status).json({ ok: false, error: (err && err.message) || '服务器内部错误' });
});

const server = app.listen(config.port, config.host, async function () {
  const shown = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
  console.log('');
  console.log('  个人资金台账管家 · 服务已启动');
  console.log('  地址   http://' + shown + ':' + config.port);
  console.log('  环境   ' + config.env + ' · Node ' + process.version);
  console.log('  版本   v' + config.app.version + (config.app.build ? ' · 构建 ' + config.app.build : ''));
  console.log('  数据库 ' + config.db.user + '@' + config.db.host + ':' + config.db.port + '/' + config.db.database);

  const ok = await db.init();
  if (ok) {
    const info = await db.health();
    console.log('  状态   已连接 MySQL ' + (info.server || '') + ' · 表结构 v' + (info.schemaVersion || '-'));
  } else {
    console.log('  状态   ✗ 数据库连接失败：' + db.errorText(null));
    console.log('         ' + '服务已启动但接口会返回 503；修好 MySQL 后 10 秒内自动重连。');
  }

  if (config.backup.enabled) {
    backup.startScheduler(function (result) {
      repo.logChange(null, 'db.backup', result.file + ' - ' + Math.round(result.size / 1024) + 'KB - ' + result.reason);
    });
    console.log('  备份   每天 ' + config.backup.time + ' 之后自动 mysqldump，保留 ' + config.backup.keep + ' 份');
    console.log('         目录 ' + config.backup.dir);
  } else {
    console.log('  备份   已关闭（BACKUP_ENABLED=false）');
  }
  console.log('');
});

server.on('error', function (err) {
  if (err.code === 'EADDRINUSE') {
    console.error('端口 ' + config.port + ' 已被占用，请在 .env 里改 PORT 或先关掉占用进程。');
  } else {
    console.error('服务启动失败：', err);
  }
  process.exit(1);
});

async function shutdown(signal) {
  console.log('\n收到 ' + signal + '，正在关闭…');
  server.close(async function () {
    await db.close();
    process.exit(0);
  });
  setTimeout(function () { process.exit(0); }, 4000).unref();
}

process.on('SIGINT', function () { shutdown('SIGINT'); });
process.on('SIGTERM', function () { shutdown('SIGTERM'); });

module.exports = app;
