-- ---------------------------------------------------------------------------
-- 个人资金台账管家 · MySQL 8.0 结构
-- 用法：
--   mysql -u root -p < sql/schema.sql
-- 或直接 `npm run db:init`（服务端会自动建库建表，无需手动执行本文件）
-- 字符集统一 utf8mb4，引擎 InnoDB，时间统一取数据库服务器本地时间。
-- ---------------------------------------------------------------------------

CREATE DATABASE IF NOT EXISTS `personal_ledger`
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

USE `personal_ledger`;

-- 版本与迁移标记 -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `app_meta` (
  `k`          VARCHAR(64)  NOT NULL,
  `v`          VARCHAR(255) NOT NULL,
  `updated_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`k`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '元数据 / 结构版本';

-- 账户（多用户；role=admin 可管理用户，member 只能用自己那份台账） ----------
CREATE TABLE IF NOT EXISTS `app_user` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username`       VARCHAR(64)     NOT NULL DEFAULT 'owner',
  `display_name`   VARCHAR(64)     NULL COMMENT '显示名，可留空',
  `role`           ENUM('admin','member') NOT NULL DEFAULT 'member' COMMENT 'admin=管理员 member=普通用户',
  `status`         ENUM('active','disabled') NOT NULL DEFAULT 'active' COMMENT 'disabled 无法登录',
  `created_by`     BIGINT UNSIGNED NULL COMMENT '由哪个管理员创建',
  `perms`          JSON            NULL COMMENT '该用户的菜单/按钮权限（只记录隐藏项）',
  `pwd_algo`       VARCHAR(16)     NOT NULL DEFAULT 'scrypt',
  `pwd_salt`       CHAR(32)        NOT NULL,
  `pwd_hash`       CHAR(128)       NOT NULL,
  `created_at`     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `pwd_changed_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_login_at`  DATETIME        NULL,
  `login_count`    INT UNSIGNED    NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`),
  KEY `idx_role_status` (`role`, `status`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '账户 / 角色 / 访问密码';

-- 登录会话（会话令牌只存服务端，浏览器仅持有 HttpOnly Cookie） --------------
CREATE TABLE IF NOT EXISTS `user_session` (
  `token`        CHAR(64)        NOT NULL,
  `user_id`      BIGINT UNSIGNED NOT NULL,
  `remember`     TINYINT(1)      NOT NULL DEFAULT 0,
  `ip`           VARCHAR(45)     NULL,
  `user_agent`   VARCHAR(255)    NULL,
  `created_at`   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_seen_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at`   DATETIME        NOT NULL,
  PRIMARY KEY (`token`),
  KEY `idx_user_expire` (`user_id`, `expires_at`),
  CONSTRAINT `fk_session_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '登录会话';

-- 台账主文档（参数 / 现金流 / 贷款记录 / 皮肤 / 权限等整体快照） -------------
CREATE TABLE IF NOT EXISTS `ledger_state` (
  `user_id`       BIGINT UNSIGNED NOT NULL,
  `rev`           INT UNSIGNED    NOT NULL DEFAULT 1,
  `payload`       JSON            NOT NULL,
  `payload_bytes` INT UNSIGNED    NOT NULL DEFAULT 0,
  `updated_at`    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_state_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '台账主快照（JSON）';

-- 我的资料：文档保存 / 测试资料 / 环境地址 共用结构 --------------------------
CREATE TABLE IF NOT EXISTS `doc_item` (
  `id`         VARCHAR(24)  NOT NULL COMMENT '前端生成的短 id',
  `user_id`    BIGINT UNSIGNED NOT NULL,
  `kind`       ENUM('doc','test','env') NOT NULL COMMENT 'doc=文档保存 test=测试资料 env=环境地址',
  `title`      VARCHAR(200) NOT NULL,
  `body`       MEDIUMTEXT   NULL,
  `url`        VARCHAR(1000) NULL,
  `env`        ENUM('dev','test','prod','other') NOT NULL DEFAULT 'other',
  `item_date`  DATE         NOT NULL COMMENT '前端展示的日期（at）',
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`, `id`),
  KEY `idx_kind_date` (`user_id`, `kind`, `item_date`),
  CONSTRAINT `fk_doc_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '资料 / 测试资料 / 环境地址';

-- 日程事件（自建待办；还款日与记账日由台账推算，不入库） --------------------
CREATE TABLE IF NOT EXISTS `calendar_event` (
  `id`         VARCHAR(24)  NOT NULL,
  `user_id`    BIGINT UNSIGNED NOT NULL,
  `event_date` DATE         NOT NULL,
  `title`      VARCHAR(200) NOT NULL,
  `kind`       ENUM('note','pay','other') NOT NULL DEFAULT 'note',
  `source`     VARCHAR(16)  NOT NULL DEFAULT 'manual' COMMENT 'manual / bulk',
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`, `id`),
  KEY `idx_date` (`user_id`, `event_date`),
  CONSTRAINT `fk_event_user` FOREIGN KEY (`user_id`) REFERENCES `app_user` (`id`) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '日程事件';

-- 变更流水（写入/导入/改密/登录，便于排查与审计） --------------------------
CREATE TABLE IF NOT EXISTS `change_log` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`    BIGINT UNSIGNED NULL,
  `action`     VARCHAR(32)     NOT NULL,
  `detail`     VARCHAR(255)    NULL,
  `ip`         VARCHAR(45)     NULL,
  `created_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_time` (`user_id`, `created_at`)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '变更流水';

INSERT INTO `app_meta` (`k`, `v`) VALUES ('schema_version', '3')
  ON DUPLICATE KEY UPDATE `v` = `v`;
