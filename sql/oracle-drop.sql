-- ---------------------------------------------------------------------------
-- 个人资金台账管家 · Oracle 清空表结构（危险：会删除全部台账数据！）
-- 仅在重建空库时使用；以应用用户（如 ledger）登录后执行：
--   sqlplus ledger/你的密码@//127.0.0.1:1521/ORCLPDB1
--   SQL> @oracle-drop.sql
--
-- 可重复执行：不存在的表/序列会自动跳过，不会因为「对象不存在」中断。
-- 会一并删除序列 APP_USER_SEQ / CHANGE_LOG_SEQ（触发器随表自动删除）。
-- 兼容 Oracle 11g 及以上。
-- ---------------------------------------------------------------------------

BEGIN
  FOR t IN (
    SELECT table_name
      FROM user_tables
     WHERE table_name IN ('CHANGE_LOG', 'CALENDAR_EVENT', 'DOC_ITEM', 'LEDGER_STATE',
                          'USER_SESSION', 'APP_USER', 'APP_META')
  ) LOOP
    EXECUTE IMMEDIATE 'DROP TABLE "' || t.table_name || '" CASCADE CONSTRAINTS';
  END LOOP;

  FOR s IN (
    SELECT sequence_name
      FROM user_sequences
     WHERE sequence_name IN ('APP_USER_SEQ', 'CHANGE_LOG_SEQ')
  ) LOOP
    EXECUTE IMMEDIATE 'DROP SEQUENCE "' || s.sequence_name || '"';
  END LOOP;
END;
/
