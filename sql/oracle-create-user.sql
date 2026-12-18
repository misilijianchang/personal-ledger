-- ---------------------------------------------------------------------------
-- 个人资金台账管家 · Oracle 部署：创建应用用户（以 SYSDBA 身份执行）
--
-- 执行方式（二选一）：
--   sqlplus / as sysdba
--   SQL> @oracle-create-user.sql
--
-- 或（已配置 root 风格连接）：
--   sqlplus sys/你的sys密码@//127.0.0.1:1521/ORCLCDB as sysdba
--   SQL> @oracle-create-user.sql
--
-- 多租户（CDB/PDB，仅 Oracle 12c+ 有）注意：如果目标 PDB 不是默认打开的容器，请先执行：
--   ALTER SESSION SET CONTAINER = ORCLPDB1;
-- （把 ORCLPDB1 换成你的 PDB 名，可用 SHOW PDBS 查看；Oracle 11g 没有 PDB，直接忽略这两行）
--
-- 适用版本：Oracle 11g (11.2) 及以上均可；11g XE 的服务名通常是 XE。
--
-- 执行前请修改下面的密码！需与配置文件 personal-ledger.properties 里的 db.password 一致。
-- 说明：ledger / LEDGER_DATA 均为示例名称，请替换为实际的账号与表空间；
--       表空间需已存在：SELECT tablespace_name FROM dba_tablespaces;
-- ---------------------------------------------------------------------------

-- 应用数据表空间为 LEDGER_DATA（如实际表空间名不同请全部替换）
CREATE USER ledger IDENTIFIED BY "ChangeThis_Ledger_Pwd_2026"
  DEFAULT TABLESPACE LEDGER_DATA
  TEMPORARY TABLESPACE TEMP
  QUOTA UNLIMITED ON LEDGER_DATA;

-- 应用运行只需连接、建表、建序列、建视图（表结构脚本只用普通 SQL，不用触发器/存储过程）
GRANT CREATE SESSION, CREATE TABLE, CREATE SEQUENCE, CREATE VIEW, CREATE TRIGGER TO ledger;

-- ---------------------------------------------------------------------------
-- 如果应用账号已经存在，不要重复执行上面的 CREATE USER；
-- 直接以 SYSDBA 执行下面这行（把 <应用账号> 换成实际账号），修正默认表空间与配额（解决 ORA-01950: no privileges on tablespace 'USERS'）：
--   ALTER USER <应用账号> DEFAULT TABLESPACE LEDGER_DATA QUOTA UNLIMITED ON LEDGER_DATA;
-- 然后以该账号登录，按顺序执行 oracle-schema.sql、oracle-data.sql。
-- ---------------------------------------------------------------------------

-- 常见问题：
--   执行脚本报 ORA-01950: no privileges on tablespace 'USERS'：
--     说明应用账号的 DEFAULT TABLESPACE 仍是 USERS，而该账号对 USERS 没有配额。
--     以 SYSDBA（sqlplus / as sysdba）执行（把 ledger 换成实际账号与表空间）：
--       ALTER USER ledger DEFAULT TABLESPACE LEDGER_DATA QUOTA UNLIMITED ON LEDGER_DATA;
--     oracle-schema.sql 已对所有表/索引显式写 TABLESPACE LEDGER_DATA；
--     若仍报 ORA-01950（对表空间 'LEDGER_DATA' 无权限），说明缺少 LEDGER_DATA 配额，同样用上面 ALTER USER 修正
--     （或 GRANT UNLIMITED TABLESPACE TO ledger;），之后先执行 oracle-drop.sql 清理残留，再重跑 oracle-schema.sql。
--   若是在本文件的 CREATE USER 就报 ORA-01950，说明当前登录账号不是 SYS/SYSTEM（没有 UNLIMITED TABLESPACE
--   权限，无法给新用户分配配额），请改用 sqlplus / as sysdba 或 sys 密码 as sysdba 执行本脚本。
--   请先确认 LEDGER_DATA 表空间存在：SELECT tablespace_name FROM dba_tablespaces;
--   （不存在时由 SYSDBA 创建：CREATE BIGFILE TABLESPACE LEDGER_DATA DATAFILE '...' SIZE 1G AUTOEXTEND ON;）

-- 如果 oracle-schema.sql 由 DBA 用其他账号导入到 LEDGER 用户下，可启用下面这行（按需取消注释）：
-- ALTER USER ledger DEFAULT ROLE CONNECT, RESOURCE;
