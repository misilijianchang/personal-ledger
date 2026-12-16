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
-- ---------------------------------------------------------------------------

-- 应用数据表空间为 LEDGER_DATA（请确认它已存在：SELECT tablespace_name FROM dba_tablespaces;）
CREATE USER ledger IDENTIFIED BY "ChangeThis_Ledger_Pwd_2026"
  DEFAULT TABLESPACE LEDGER_DATA
  TEMPORARY TABLESPACE TEMP
  QUOTA UNLIMITED ON LEDGER_DATA;

-- 应用运行只需连接、建表、建序列、建视图（表结构脚本只用普通 SQL，不用触发器/存储过程）
GRANT CREATE SESSION, CREATE TABLE, CREATE SEQUENCE, CREATE VIEW, CREATE TRIGGER TO ledger;

-- 常见问题：
--   若之后以 ledger 执行 oracle-schema.sql 报 ORA-01950（对表空间 'LEDGER_DATA' 无权限），
--   说明 ledger 缺少 LEDGER_DATA 空间配额或当前实例/容器与建用户时不一致。以 SYSDBA 补执行：
--       ALTER USER ledger DEFAULT TABLESPACE LEDGER_DATA QUOTA UNLIMITED ON LEDGER_DATA;
--   （或 GRANT UNLIMITED TABLESPACE TO ledger;）然后再用 ledger 重跑 oracle-schema.sql。
--   若是在本文件的 CREATE USER 就报 ORA-01950，说明当前登录账号不是 SYS/SYSTEM（没有 UNLIMITED TABLESPACE
--   权限，无法给新用户分配配额），请改用 sqlplus / as sysdba 或 sys 密码 as sysdba 执行本脚本。

-- 如果 oracle-schema.sql 由 DBA 用其他账号导入到 LEDGER 用户下，可启用下面这行（按需取消注释）：
-- ALTER USER ledger DEFAULT ROLE CONNECT, RESOURCE;
