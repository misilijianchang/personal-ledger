#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Oracle 逻辑备份示例（使用 Data Pump expdp 导出 LEDGER 用户的全部对象与数据）
#
# 用法（在 Oracle 数据库服务器上以 oracle / root 切到 oracle 用户执行）：
#   sudo -u oracle DB_PASSWORD='你的ledger密码' bash backup-oracle.sh
#
# 说明：
#   - 需要先以 DBA 创建目录对象并授权给 ledger：
#       CREATE OR REPLACE DIRECTORY ledger_dump AS '/var/backups/personal-ledger';
#       GRANT READ, WRITE ON DIRECTORY ledger_dump TO ledger;
#   - 下面脚本把 dmp 导出到 LEDGER_DUMP 目录；保留份数可自行用 find/cron 清理。
#   - 也可以改用 RMAN 做物理备份，或定期用客户端导出 JSON 备份。
# ---------------------------------------------------------------------------
set -euo pipefail

ORACLE_HOME="${ORACLE_HOME:-/opt/oracle/product/19c/dbhome_1}"   # 11g 通常为 /u01/app/oracle/product/11.2.0/dbhome_1
ORACLE_SID="${ORACLE_SID:-ORCLCDB}"
CONNECT_STRING="${CONNECT_STRING:-//127.0.0.1:1521/ORCLPDB1}"   # 11g 改为 //127.0.0.1:1521/orcl 或 XE
DUMP_DIR="${DUMP_DIR:-LEDGER_DUMP}"
DB_PASSWORD="${DB_PASSWORD:?请设置 DB_PASSWORD 环境变量（ledger 用户密码）}"

export ORACLE_HOME ORACLE_SID
export PATH="$ORACLE_HOME/bin:$PATH"

STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="ledger_${STAMP}.dmp"
LOG="ledger_${STAMP}.expdp.log"

echo "[backup] 开始导出 schema=ledger -> ${DUMP_DIR}/${FILE}"
expdp "ledger/${DB_PASSWORD}@${CONNECT_STRING}" \
  schemas=ledger \
  directory="$DUMP_DIR" \
  dumpfile="$FILE" \
  logfile="$LOG"
# 注：compression=all 需要 EE 版 Advanced Compression 选项，XE / 标准版请勿开启，这里默认不压缩。

echo "[backup] 完成。导出文件位于数据库服务器上的目录对象 ${DUMP_DIR} 对应路径，日志 ${LOG}"
