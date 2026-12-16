-- ---------------------------------------------------------------------------
-- 个人资金台账管家 · Oracle 清空表结构（危险：会删除全部台账数据！）
-- 仅在重建空库时使用；以应用用户（如 ledger）登录后执行：
--   sqlplus ledger/你的密码@//127.0.0.1:1521/ORCLPDB1
--   SQL> @oracle-drop.sql
-- ---------------------------------------------------------------------------

DROP TABLE change_log;
DROP TABLE calendar_event;
DROP TABLE doc_item;
DROP TABLE ledger_state;
DROP TABLE user_session;
DROP TABLE app_user;
DROP TABLE app_meta;
