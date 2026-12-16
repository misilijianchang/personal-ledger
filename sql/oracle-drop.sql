-- ---------------------------------------------------------------------------
-- 个人资金台账管家 · Oracle 清空表结构（危险：会删除全部台账数据！）
-- 仅在重建空库时使用；以应用用户（如 ledger）登录后执行：
--   sqlplus ledger/你的密码@//127.0.0.1:1521/ORCLPDB1
--   SQL> @oracle-drop.sql
--
-- 说明：全文是普通 DROP 语句，任何客户端都能整段执行（无 PL/SQL 块、无 "/"）。
-- 若某个对象本来就不存在，会提示 ORA-00942（表或视图不存在）或
-- ORA-02289（序列不存在），忽略该行继续执行即可。
-- 兼容 Oracle 11g 及以上。
-- ---------------------------------------------------------------------------

DROP TABLE change_log;
DROP TABLE calendar_event;
DROP TABLE doc_item;
DROP TABLE ledger_state;
DROP TABLE user_session;
DROP TABLE app_user;
DROP TABLE app_meta;
DROP SEQUENCE change_log_seq;
DROP SEQUENCE app_user_seq;
