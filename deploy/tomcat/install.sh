#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 个人资金台账管家 · Tomcat 9 + Oracle 安装脚本（以 root 运行）
#
# 用法（在解压后的部署包根目录）：
#   sudo CATALINA_HOME=/opt/tomcat bash deploy/tomcat/install.sh
#
# 可选环境变量：
#   CATALINA_BASE   默认等于 CATALINA_HOME
#   LEDGER_HOME     文档/SQL 存放目录，默认 /opt/personal-ledger
#
# 做四件事：
#   1. 把 SQL、说明文档复制到 /opt/personal-ledger
#   2. 把 personal-ledger.war 部署为 ROOT.war（应用必须挂在根上下文，前端使用 /api、/assets 绝对路径）
#   3. 如不存在则生成 ${catalina.base}/conf/personal-ledger.properties（保留已有配置）
#   4. 复制 ojdbc8.jar 到 Tomcat lib（JNDI 可选使用）
#
# 默认不重启 Tomcat；加 --restart 参数可调用 shutdown.sh / startup.sh 重启。
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
TOMCAT_HOME="${CATALINA_HOME:-/opt/tomcat}"
TOMCAT_BASE="${CATALINA_BASE:-$TOMCAT_HOME}"
APP_HOME="${LEDGER_HOME:-/opt/personal-ledger}"
WAR_SRC="$SRC_DIR/personal-ledger.war"

say()  { printf '\033[1;36m[install]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[install]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[install]\033[0m %s\n' "$*" >&2; exit 1; }

[ "${EUID:-$(id -u)}" -eq 0 ] || die "请用 root 运行：sudo CATALINA_HOME=/opt/tomcat bash deploy/tomcat/install.sh"
[ -f "$WAR_SRC" ] || die "找不到 $WAR_SRC，请在解压后的部署包根目录执行"
[ -d "$TOMCAT_BASE/webapps" ] || die "未找到 Tomcat 目录：$TOMCAT_BASE/webapps（请设置 CATALINA_HOME=/你的/tomcat）"

say "复制 SQL 与说明文档到 $APP_HOME"
install -d -m 755 "$APP_HOME" "$APP_HOME/sql" "$APP_HOME/deploy"
if [ "$SRC_DIR" != "$APP_HOME" ]; then
  cp "$SRC_DIR"/sql/*.sql "$APP_HOME/sql/"
  [ -f "$SRC_DIR/README-TOMCAT-ORACLE.md" ] && cp "$SRC_DIR/README-TOMCAT-ORACLE.md" "$APP_HOME/"
  [ -f "$SRC_DIR/CHANGELOG.md" ] && cp "$SRC_DIR/CHANGELOG.md" "$APP_HOME/"
  cp "$SCRIPT_DIR"/*.sh "$SCRIPT_DIR"/*.example "$APP_HOME/deploy/"
  chmod +x "$APP_HOME/deploy/"*.sh
fi

say "部署 WAR 为 ROOT.war（根上下文）"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$TOMCAT_BASE/webapps-backup/$STAMP"
mkdir -p "$BACKUP_DIR"
if [ -d "$TOMCAT_BASE/webapps/ROOT" ]; then
  mv "$TOMCAT_BASE/webapps/ROOT" "$BACKUP_DIR/ROOT.exploded"
  say "已备份原有 ROOT 应用到 $BACKUP_DIR/ROOT.exploded"
fi
if [ -f "$TOMCAT_BASE/webapps/ROOT.war" ]; then
  mv "$TOMCAT_BASE/webapps/ROOT.war" "$BACKUP_DIR/ROOT.war"
  say "已备份原有 ROOT.war 到 $BACKUP_DIR/ROOT.war"
fi
cp "$WAR_SRC" "$TOMCAT_BASE/webapps/ROOT.war"
chmod 644 "$TOMCAT_BASE/webapps/ROOT.war"

CONF_FILE="$TOMCAT_BASE/conf/personal-ledger.properties"
if [ ! -f "$CONF_FILE" ]; then
  install -m 640 "$SCRIPT_DIR/personal-ledger.properties.example" "$CONF_FILE"
  CONF_GROUP="$(stat -c '%G' "$TOMCAT_BASE/conf" 2>/dev/null || echo root)"
  chown "root:$CONF_GROUP" "$CONF_FILE" 2>/dev/null || true
  say "已生成 $CONF_FILE（请修改 db.url / db.user / db.password）"
else
  say "保留已有配置 $CONF_FILE"
fi

if [ -f "$SRC_DIR/lib/ojdbc8.jar" ] && [ -d "$TOMCAT_HOME/lib" ]; then
  if [ ! -f "$TOMCAT_HOME/lib/ojdbc8.jar" ]; then
    cp "$SRC_DIR/lib/ojdbc8.jar" "$TOMCAT_HOME/lib/ojdbc8.jar"
    chmod 644 "$TOMCAT_HOME/lib/ojdbc8.jar"
    say "已复制 ojdbc8.jar 到 $TOMCAT_HOME/lib（供 JNDI 数据源可选使用）"
  fi
fi

echo
say "部署完成。接下来："
echo "  1) 初始化 Oracle（详见 $APP_HOME/README-TOMCAT-ORACLE.md）："
echo "       以 SYSDBA 执行 $APP_HOME/sql/oracle-create-user.sql（先改密码）"
echo "       以 ledger 用户执行 $APP_HOME/sql/oracle-schema.sql"
echo "  2) 编辑配置：$CONF_FILE（db.password 与 SQL 中一致）"
echo "  3) 重启 Tomcat："
echo "       $TOMCAT_HOME/bin/shutdown.sh ; $TOMCAT_HOME/bin/startup.sh"
echo "     （若为 systemd 管理：sudo systemctl restart tomcat）"
echo "  4) 验证：curl http://127.0.0.1:8080/api/health"
echo "  5) 浏览器访问 http://服务器IP:8080/ ，首次会引导创建管理员"
echo

if [ "${1:-}" = "--restart" ]; then
  if [ -x "$TOMCAT_HOME/bin/shutdown.sh" ] && [ -x "$TOMCAT_HOME/bin/startup.sh" ]; then
    say "按 --restart 参数重启 Tomcat"
    CATALINA_HOME="$TOMCAT_HOME" CATALINA_BASE="$TOMCAT_BASE" "$TOMCAT_HOME/bin/shutdown.sh" 2>/dev/null || true
    sleep 2
    CATALINA_HOME="$TOMCAT_HOME" CATALINA_BASE="$TOMCAT_BASE" "$TOMCAT_HOME/bin/startup.sh" || warn "startup.sh 失败，请检查 JAVA_HOME / Tomcat 日志"
  else
    warn "未找到 Tomcat 的 shutdown.sh/startup.sh，请手动重启"
  fi
fi
