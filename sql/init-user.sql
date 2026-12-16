-- ---------------------------------------------------------------------------
-- 个人资金台账管家 · Linux 部署：创建数据库与专用账号（MySQL 8.0+）
--
-- 用法（在项目根目录执行，需 MySQL 管理员权限）：
--   1) 先把下面三处 ChangeThis_Ledger_Pwd_2026 改成你自己的强密码
--      （需与 .env 里的 DB_PASSWORD 完全一致）
--   2) 执行：sudo mysql < sql/init-user.sql        （Debian/Ubuntu 的 root 走 socket 认证）
--      或：  mysql -u root -p < sql/init-user.sql   （其他发行版 / 已有 root 密码）
--
-- 说明：应用启动时会自动建库建表；本文件只负责预先建好库、账号和授权。
--       如需手动建表，再执行：mysql -u root -p < sql/schema.sql
-- ---------------------------------------------------------------------------

CREATE DATABASE IF NOT EXISTS `personal_ledger`
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

-- 本机 TCP（127.0.0.1）与 localhost socket 两种连接都授权
CREATE USER IF NOT EXISTS 'ledger'@'127.0.0.1' IDENTIFIED BY 'ChangeThis_Ledger_Pwd_2026';
ALTER USER 'ledger'@'127.0.0.1' IDENTIFIED BY 'ChangeThis_Ledger_Pwd_2026';
GRANT ALL PRIVILEGES ON `personal_ledger`.* TO 'ledger'@'127.0.0.1';

CREATE USER IF NOT EXISTS 'ledger'@'localhost' IDENTIFIED BY 'ChangeThis_Ledger_Pwd_2026';
ALTER USER 'ledger'@'localhost' IDENTIFIED BY 'ChangeThis_Ledger_Pwd_2026';
GRANT ALL PRIVILEGES ON `personal_ledger`.* TO 'ledger'@'localhost';

FLUSH PRIVILEGES;
