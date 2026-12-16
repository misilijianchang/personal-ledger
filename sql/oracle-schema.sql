-- ---------------------------------------------------------------------------
-- 个人资金台账管家 · Oracle 表结构（结构版本 v3）
--
-- 以应用用户（如 ledger）登录后执行一次：
--   sqlplus ledger/你的密码@//127.0.0.1:1521/ORCLPDB1
--   SQL> @oracle-schema.sql
--
-- 说明：
--   - 兼容 Oracle 11g（11.2）及以上（11g / 12c / 18c / 19c / 21c / 23ai 均可）。
--     11g 不支持 IDENTITY 列（会报 ORA-02000: 缺失 ALWAYS 关键字），
--     因此自增主键改为「序列 SEQUENCE」实现：APP_USER / CHANGE_LOG 的主键由 Java 端
--     插入时直接取 APP_USER_SEQ.NEXTVAL / CHANGE_LOG_SEQ.NEXTVAL，不建触发器。
--   - 全文只有普通 SQL 语句（以分号分隔），没有 PL/SQL 块和 "/" 分隔符，
--     PL/SQL Developer、DBeaver、Navicat、SQL Developer、sqlplus 都能整段执行。
--   - 所有表与索引显式建在 LEDGER_DATA 表空间（不依赖账号的 DEFAULT TABLESPACE，
--     避免账号默认表空间是 USERS 且无配额时报 ORA-01950: no privileges on tablespace 'USERS'）。
--     前置条件：应用账号对 LEDGER_DATA 有配额，可由 SYSDBA 执行
--       ALTER USER <应用账号> DEFAULT TABLESPACE LEDGER_DATA QUOTA UNLIMITED ON LEDGER_DATA;
--   - 在空 schema 下执行一次；若之前执行失败残留了部分表/序列，请先执行 oracle-drop.sql（提示对象不存在的行忽略即可）。
--   - 字符长度使用 CHAR 语义，避免中文按字节超长（ORA-12899）。
--   - JSON（台账快照）与权限存在 CLOB 中，由 Java 应用校验与解析。
--   - 11g 没有 PDB（多租户）概念；12c+ 若当前在 CDB$ROOT，请先 ALTER SESSION SET CONTAINER = 你的PDB。
-- ---------------------------------------------------------------------------

/* 序列：给 app_user / change_log 自增主键（11g 起通用） --------------------- */
CREATE SEQUENCE app_user_seq START WITH 1 INCREMENT BY 1 NOCACHE NOCYCLE;
CREATE SEQUENCE change_log_seq START WITH 1 INCREMENT BY 1 NOCACHE NOCYCLE;

/* 元数据 / 结构版本 ------------------------------------------------------- */
CREATE TABLE app_meta (
  k          VARCHAR2(64 CHAR)  NOT NULL,
  v          VARCHAR2(255 CHAR) NOT NULL,
  updated_at DATE               DEFAULT SYSDATE NOT NULL,
  CONSTRAINT pk_app_meta PRIMARY KEY (k)
) TABLESPACE LEDGER_DATA;

/* 账户（多用户；admin 可管理用户，member 只能用自己的台账） ---------------- */
CREATE TABLE app_user (
  id             NUMBER(19)         NOT NULL,
  username       VARCHAR2(64 CHAR)  DEFAULT 'owner' NOT NULL,
  display_name   VARCHAR2(64 CHAR),
  role           VARCHAR2(10 CHAR)  DEFAULT 'member' NOT NULL,
  status         VARCHAR2(10 CHAR)  DEFAULT 'active' NOT NULL,
  created_by     NUMBER(19),
  perms          CLOB,
  pwd_algo       VARCHAR2(16 CHAR)  DEFAULT 'scrypt' NOT NULL,
  pwd_salt       CHAR(32)           NOT NULL,
  pwd_hash       CHAR(128)          NOT NULL,
  created_at     DATE               DEFAULT SYSDATE NOT NULL,
  pwd_changed_at DATE               DEFAULT SYSDATE NOT NULL,
  last_login_at  DATE,
  login_count    NUMBER(10)         DEFAULT 0 NOT NULL,
  CONSTRAINT pk_app_user PRIMARY KEY (id),
  CONSTRAINT uk_app_user_username UNIQUE (username),
  CONSTRAINT ck_app_user_role CHECK (role IN ('admin', 'member')),
  CONSTRAINT ck_app_user_status CHECK (status IN ('active', 'disabled'))
) TABLESPACE LEDGER_DATA;
CREATE INDEX idx_app_user_role_status ON app_user (role, status) TABLESPACE LEDGER_DATA;

/* 登录会话（令牌只存服务端，浏览器仅持有 HttpOnly Cookie） ----------------- */
CREATE TABLE user_session (
  token         CHAR(64)           NOT NULL,
  user_id       NUMBER(19)         NOT NULL,
  remember_me   NUMBER(1)          DEFAULT 0 NOT NULL,
  ip            VARCHAR2(45 CHAR),
  user_agent    VARCHAR2(255 CHAR),
  created_at    DATE               DEFAULT SYSDATE NOT NULL,
  last_seen_at  DATE               DEFAULT SYSDATE NOT NULL,
  expires_at    DATE               NOT NULL,
  CONSTRAINT pk_user_session PRIMARY KEY (token),
  CONSTRAINT fk_session_user FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE,
  CONSTRAINT ck_session_remember CHECK (remember_me IN (0, 1))
) TABLESPACE LEDGER_DATA;
CREATE INDEX idx_session_user_expire ON user_session (user_id, expires_at) TABLESPACE LEDGER_DATA;

/* 台账主文档（参数 / 现金流 / 贷款记录 / 皮肤等整体快照，JSON 存 CLOB） ---- */
CREATE TABLE ledger_state (
  user_id       NUMBER(19)         NOT NULL,
  rev           NUMBER(10)         DEFAULT 1 NOT NULL,
  payload       CLOB               NOT NULL,
  payload_bytes NUMBER(10)         DEFAULT 0 NOT NULL,
  updated_at    DATE               DEFAULT SYSDATE NOT NULL,
  CONSTRAINT pk_ledger_state PRIMARY KEY (user_id),
  CONSTRAINT fk_state_user FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE
) TABLESPACE LEDGER_DATA;

/* 我的资料：文档保存 / 测试资料 / 环境地址 --------------------------------- */
CREATE TABLE doc_item (
  id         VARCHAR2(24 CHAR)  NOT NULL,
  user_id    NUMBER(19)         NOT NULL,
  kind       VARCHAR2(10 CHAR)  NOT NULL,
  title      VARCHAR2(200 CHAR) NOT NULL,
  body       CLOB,
  url        VARCHAR2(1000 CHAR),
  env        VARCHAR2(10 CHAR)  DEFAULT 'other' NOT NULL,
  item_date  DATE               NOT NULL,
  created_at DATE               DEFAULT SYSDATE NOT NULL,
  updated_at DATE               DEFAULT SYSDATE NOT NULL,
  CONSTRAINT pk_doc_item PRIMARY KEY (user_id, id),
  CONSTRAINT fk_doc_user FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE,
  CONSTRAINT ck_doc_kind CHECK (kind IN ('doc', 'test', 'env')),
  CONSTRAINT ck_doc_env CHECK (env IN ('dev', 'test', 'prod', 'other'))
) TABLESPACE LEDGER_DATA;
CREATE INDEX idx_doc_kind_date ON doc_item (user_id, kind, item_date) TABLESPACE LEDGER_DATA;

/* 日程事件（自建待办；还款日与记账日由台账推算，不入库） ------------------- */
CREATE TABLE calendar_event (
  id         VARCHAR2(24 CHAR)  NOT NULL,
  user_id    NUMBER(19)         NOT NULL,
  event_date DATE               NOT NULL,
  title      VARCHAR2(200 CHAR) NOT NULL,
  kind       VARCHAR2(10 CHAR)  DEFAULT 'note' NOT NULL,
  source     VARCHAR2(16 CHAR)  DEFAULT 'manual' NOT NULL,
  created_at DATE               DEFAULT SYSDATE NOT NULL,
  CONSTRAINT pk_calendar_event PRIMARY KEY (user_id, id),
  CONSTRAINT fk_event_user FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE,
  CONSTRAINT ck_event_kind CHECK (kind IN ('note', 'pay', 'other'))
) TABLESPACE LEDGER_DATA;
CREATE INDEX idx_event_date ON calendar_event (user_id, event_date) TABLESPACE LEDGER_DATA;

/* 变更流水（写入 / 导入 / 改密 / 登录，便于排查与审计） ------------------- */
CREATE TABLE change_log (
  id         NUMBER(19)         NOT NULL,
  user_id    NUMBER(19),
  action     VARCHAR2(32 CHAR)  NOT NULL,
  detail     VARCHAR2(255 CHAR),
  ip         VARCHAR2(45 CHAR),
  created_at DATE               DEFAULT SYSDATE NOT NULL,
  CONSTRAINT pk_change_log PRIMARY KEY (id)
) TABLESPACE LEDGER_DATA;
CREATE INDEX idx_change_user_time ON change_log (user_id, created_at) TABLESPACE LEDGER_DATA;

/* 结构版本标记 ------------------------------------------------------------- */
MERGE INTO app_meta t
USING (SELECT 'schema_version' AS k, '3' AS v FROM dual) s
ON (t.k = s.k)
WHEN MATCHED THEN UPDATE SET t.v = s.v, t.updated_at = SYSDATE
WHEN NOT MATCHED THEN INSERT (k, v, updated_at) VALUES (s.k, s.v, SYSDATE);

COMMIT;
