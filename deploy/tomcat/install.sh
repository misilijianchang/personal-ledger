#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 个人资金台账管家 · Tomcat 9 + Oracle 安装脚本
#
# 用 Tomcat 的运行用户执行即可（推荐，如 tomcat 用户），不需要 root：
#   bash deploy/tomcat/install.sh
#   bash deploy/tomcat/install.sh --restart
# 也可以用 root 执行（脚本会把生成的配置交给 Tomcat 属主）：
#   sudo CATALINA_HOME=/opt/tomcat bash deploy/tomcat/install.sh
#
# 部署目标：webapps/xfbiderjc/（展开式应用目录，上下文路径 /xfbiderjc/；兼容旧的 xfbiderjc.war）
#   访问地址：http://服务器IP:8888/xfbiderjc/（脚本默认把 HTTP Connector 端口改为 8888）
#   已有的 ROOT 应用不会被改动或删除。
#   注：SQL 脚本（建用户/建表）需事先在数据库执行，本脚本不涉及数据库操作。
#
# 可选环境变量：
#   CATALINA_HOME   Tomcat 安装目录（未设置时自动探测 /opt/tomcat、/opt/tomcat、/usr/local/tomcat 等）
#   CATALINA_BASE   默认等于 CATALINA_HOME（发行版包安装时可能是 /var/lib/tomcat9）
#   LEDGER_HOME     说明文档存放目录；root 运行默认 /opt/personal-ledger，
#                   非 root 运行默认 $CATALINA_BASE/personal-ledger
#   TOMCAT_PORT     Tomcat HTTP Connector 端口，默认 8888（改前自动备份 server.xml；
#                   传 TOMCAT_PORT=keep 不修改，或传其他端口如 8080）
#
# 做四件事：
#   1. 把包内展开式目录 xfbiderjc/ 复制为 $CATALINA_BASE/webapps/xfbiderjc（旧 xfbiderjc 与旧 .war 先备份移走）
#   2. 如不存在则生成 ${catalina.base}/conf/personal-ledger.properties（保留已有配置）
#      优先使用同目录下已填好的 personal-ledger.properties，没有才用 .example 模板
#   3. 复制 ojdbc8.jar 到 Tomcat lib（JNDI 连接池可选；应用已内置驱动，直连模式不需要）
#   4. 把 ${catalina.base}/conf/server.xml 中 HTTP Connector 端口调整为 TOMCAT_PORT（默认 8888）
#
# 安装前检查：当前用户对 $CATALINA_BASE/webapps 是否有写权限。
# 若 Tomcat 以 tomcat 用户运行而你是 root/其他用户，请这样执行：
#   sudo -u tomcat -H bash deploy/tomcat/install.sh
# 默认不重启 Tomcat；加 --restart 参数可调用 shutdown.sh / startup.sh 重启。
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
APP_NAME="xfbiderjc"
# 优先使用展开目录（新方式）；找不到时回退旧的 WAR
DIR_SRC="$SRC_DIR/$APP_NAME"
[ -d "$DIR_SRC" ] || DIR_SRC=""
WAR_SRC="$SRC_DIR/$APP_NAME.war"
[ -f "$WAR_SRC" ] || WAR_SRC="$SRC_DIR/personal-ledger.war"

say()  { printf '\033[1;36m[install]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[install]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[install]\033[0m %s\n' "$*" >&2; exit 1; }

IS_ROOT=0
[ "${EUID:-$(id -u)}" -eq 0 ] && IS_ROOT=1
RUN_USER="$(id -un)"

# ---------- 1. 定位 Tomcat 目录 ----------
# 判定目录是否像 Tomcat：有 webapps，或同时有 bin/catalina.sh 与 conf
looks_tomcat() {
  [ -n "$1" ] && [ -d "$1" ] || return 1
  [ -d "$1/webapps" ] && return 0
  [ -f "$1/bin/catalina.sh" ] && [ -d "$1/conf" ] && return 0
  return 1
}

TOMCAT_BASE="${CATALINA_BASE:-${CATALINA_HOME:-}}"
if [ -z "$TOMCAT_BASE" ]; then
  for cand in /opt/tomcat "$HOME/tomcat" /opt/tomcat /usr/local/tomcat /var/lib/tomcat9 /var/lib/tomcat10 "$HOME/tomcat"; do
    if looks_tomcat "$cand"; then TOMCAT_BASE="$cand"; break; fi
  done
  for cand in /opt/apache-tomcat-*; do
    if looks_tomcat "$cand"; then TOMCAT_BASE="$cand"; break; fi
  done
fi
# 兜底：部署包就解压在 Tomcat 目录下（如 .../tomcat/personal-ledger-tomcat-oracle-1.5.1），向上找 3 层
if [ -z "$TOMCAT_BASE" ]; then
  probe="$SRC_DIR"
  for _ in 1 2 3; do
    probe="$(dirname "$probe")"
    if looks_tomcat "$probe"; then TOMCAT_BASE="$probe"; break; fi
  done
fi
[ -n "$TOMCAT_BASE" ] || \
  die "未找到 Tomcat 目录。请显式指定 CATALINA_HOME 后再执行，例如：CATALINA_HOME=/opt/tomcat bash deploy/tomcat/install.sh"
[ -d "$TOMCAT_BASE" ] || \
  die "CATALINA_HOME/CATALINA_BASE 指向的目录不存在：$TOMCAT_BASE"
TOMCAT_BASE="$(cd "$TOMCAT_BASE" && pwd)"
if [ ! -d "$TOMCAT_BASE/webapps" ]; then
  if mkdir -p "$TOMCAT_BASE/webapps" 2>/dev/null; then
    say "已创建 webapps 目录：$TOMCAT_BASE/webapps"
  else
    die "目录 $TOMCAT_BASE 不像 Tomcat（缺少 webapps 且无法创建）。请设置正确的 CATALINA_HOME，例如：CATALINA_HOME=/opt/tomcat bash deploy/tomcat/install.sh"
  fi
fi
TOMCAT_HOME="${CATALINA_HOME:-$TOMCAT_BASE}"
# Debian/Ubuntu 的 tomcat9 包：CATALINA_BASE=/var/lib/tomcat9，CATALINA_HOME=/usr/share/tomcat9
if [ -z "${CATALINA_HOME:-}" ] && [ "$TOMCAT_BASE" = "/var/lib/tomcat9" ] && [ -d /usr/share/tomcat9 ]; then
  TOMCAT_HOME=/usr/share/tomcat9
fi

[ -d "${DIR_SRC:-}" ] || [ -f "$WAR_SRC" ] || die "找不到部署内容：$SRC_DIR/$APP_NAME/（展开目录）或 $SRC_DIR/$APP_NAME.war，请在解压后的部署包根目录执行"

# 配置目录（Java 端固定读取 ${catalina.base}/conf/personal-ledger.properties）
CONF_DIR="$TOMCAT_BASE/conf"
# 已填好数据库信息的配置优先；没有则用模板（占位值）
if [ -f "$SCRIPT_DIR/personal-ledger.properties" ]; then
  CONF_TEMPLATE="$SCRIPT_DIR/personal-ledger.properties"
else
  CONF_TEMPLATE="$SCRIPT_DIR/personal-ledger.properties.example"
fi
if [ ! -d "$CONF_DIR" ]; then
  warn "未找到 $CONF_DIR（当前 CATALINA_BASE=$TOMCAT_BASE）。若为发行版包安装，请确认 conf 软链或设置 CATALINA_BASE。"
fi
CONF_FILE="$CONF_DIR/personal-ledger.properties"

# 文档目录默认值：非 root 时放到 Tomcat 自己目录下，避免依赖 /opt 写权限
if [ -n "${LEDGER_HOME:-}" ]; then
  APP_HOME="$LEDGER_HOME"
elif [ "$IS_ROOT" -eq 1 ]; then
  APP_HOME="/opt/personal-ledger"
else
  APP_HOME="$TOMCAT_BASE/personal-ledger"
fi

# ---------- 2. 权限检查 ----------
if [ ! -w "$TOMCAT_BASE/webapps" ]; then
  die "当前用户 $RUN_USER 对 $TOMCAT_BASE/webapps 没有写权限。请用 Tomcat 的运行用户执行（例如：sudo -u tomcat -H bash deploy/tomcat/install.sh），或以 root 执行。"
fi

# ---------- 2b. 调整 Tomcat HTTP 端口（默认 8888，TOMCAT_PORT 覆盖，传 keep/skip 不改） ----------
TOMCAT_PORT="${TOMCAT_PORT:-8888}"
PORT_HINT="$TOMCAT_PORT"
if [ "$TOMCAT_PORT" = "keep" ] || [ "$TOMCAT_PORT" = "skip" ]; then
  CUR_PORT="$(grep -oE '<Connector[^>]*[[:space:]]port="[0-9]+"' "$TOMCAT_BASE/conf/server.xml" 2>/dev/null | head -1 | sed -E 's/.*port="([0-9]+)"/\1/' || true)"
  [ -n "$CUR_PORT" ] && PORT_HINT="$CUR_PORT"
  say "按 TOMCAT_PORT=$TOMCAT_PORT 设置，不修改 server.xml（当前 HTTP 端口：${CUR_PORT:-未知}）"
else
  case "$TOMCAT_PORT" in ''|*[!0-9]*) die "TOMCAT_PORT 必须是数字端口（或 keep 不修改）：$TOMCAT_PORT" ;; esac
  [ "$TOMCAT_PORT" -ge 1 ] && [ "$TOMCAT_PORT" -le 65535 ] || die "TOMCAT_PORT 超出范围（1-65535）：$TOMCAT_PORT"
  SERVER_XML="$TOMCAT_BASE/conf/server.xml"
  if [ ! -f "$SERVER_XML" ]; then
    warn "未找到 $SERVER_XML，跳过端口调整；请手动把 <Connector port=\"...\"> 改为 $TOMCAT_PORT 后重启"
  elif [ ! -w "$SERVER_XML" ]; then
    warn "当前用户 $RUN_USER 无法写入 $SERVER_XML，跳过端口调整；请让管理员把 HTTP Connector 的 port 改为 $TOMCAT_PORT"
  else
    CUR_PORT="$(grep -oE '<Connector[^>]*[[:space:]]port="[0-9]+"' "$SERVER_XML" 2>/dev/null | head -1 | sed -E 's/.*port="([0-9]+)"/\1/' || true)"
    if [ -z "$CUR_PORT" ]; then
      warn "未在 $SERVER_XML 找到带固定端口的 <Connector port=\"...\">（可能是变量占位），跳过端口调整；请手动改为 $TOMCAT_PORT"
    elif [ "$CUR_PORT" = "$TOMCAT_PORT" ]; then
      say "Tomcat HTTP 端口已是 $TOMCAT_PORT（$SERVER_XML）"
    else
      PORT_BAK="$SERVER_XML.bak.$(date +%Y%m%d-%H%M%S)"
      cp -p "$SERVER_XML" "$PORT_BAK"
      PORT_OK=0
      if command -v python3 >/dev/null 2>&1; then
        if PORT="$TOMCAT_PORT" python3 - "$SERVER_XML" <<'PY'
import os, re, sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
pat = re.compile(r'(<Connector\b[^>]*?\bport=")(\d+)(")')
new, n = pat.subn(lambda m: m.group(1) + os.environ['PORT'] + m.group(3), s, count=1)
if n != 1:
    sys.exit(2)
open(p, 'w', encoding='utf-8').write(new)
PY
        then PORT_OK=1; fi
      elif command -v perl >/dev/null 2>&1; then
        if PORT="$TOMCAT_PORT" perl -0777 -pi -e 's/(<Connector\b[^>]*?\bport=")(\d+)(")/$1.$ENV{PORT}.$3/e' "$SERVER_XML"; then PORT_OK=1; fi
      else
        if sed -i -E "0,/(<Connector[^>]*[[:space:]]port=\")([0-9]+)(\")/s//\1${TOMCAT_PORT}\3/" "$SERVER_XML"; then PORT_OK=1; fi
      fi
      NOW_PORT="$(grep -oE '<Connector[^>]*[[:space:]]port="[0-9]+"' "$SERVER_XML" 2>/dev/null | head -1 | sed -E 's/.*port="([0-9]+)"/\1/' || true)"
      if [ "$PORT_OK" -eq 1 ] && [ "$NOW_PORT" = "$TOMCAT_PORT" ]; then
        say "已将 Tomcat HTTP 端口 $CUR_PORT → $TOMCAT_PORT（$SERVER_XML，备份 $PORT_BAK；重启 Tomcat 后生效）"
      else
        cp -p "$PORT_BAK" "$SERVER_XML" 2>/dev/null || true
        warn "自动修改 $SERVER_XML 端口失败，已恢复原文件；请手动把 HTTP Connector 的 port 从 $CUR_PORT 改成 $TOMCAT_PORT"
      fi
    fi
  fi
fi

# ---------- 3. 复制说明文档（SQL 已在数据库执行过，此处不再复制 sql/） ----------
if mkdir -p "$APP_HOME/deploy" 2>/dev/null && [ -w "$APP_HOME" ]; then
  if [ "$SRC_DIR" != "$APP_HOME" ]; then
    [ -f "$SRC_DIR/README-TOMCAT-ORACLE.md" ] && cp "$SRC_DIR/README-TOMCAT-ORACLE.md" "$APP_HOME/"
    [ -f "$SRC_DIR/CHANGELOG.md" ] && cp "$SRC_DIR/CHANGELOG.md" "$APP_HOME/"
    cp "$SCRIPT_DIR"/*.sh "$SCRIPT_DIR"/*.example "$APP_HOME/deploy/"
    chmod +x "$APP_HOME/deploy/"*.sh
  fi
  say "已复制说明文档到 $APP_HOME"
else
  warn "当前用户 $RUN_USER 无法写入文档目录 $APP_HOME，跳过复制（不影响本次部署）"
fi

# ---------- 4. 部署应用到 webapps/xfbiderjc ----------
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_ROOT="$TOMCAT_BASE/webapps-backup"
if ! mkdir -p "$BACKUP_ROOT/$STAMP" 2>/dev/null; then
  # 有的部署只给 webapps 写权限，备份放到当前用户家目录
  BACKUP_ROOT="$HOME/personal-ledger-webapps-backup"
  mkdir -p "$BACKUP_ROOT/$STAMP" || die "无法创建备份目录 $BACKUP_ROOT/$STAMP"
fi
BACKUP_DIR="$BACKUP_ROOT/$STAMP"
if [ -d "$TOMCAT_BASE/webapps/$APP_NAME" ]; then
  mv "$TOMCAT_BASE/webapps/$APP_NAME" "$BACKUP_DIR/$APP_NAME.exploded"
  say "已备份原有 $APP_NAME 目录到 $BACKUP_DIR/$APP_NAME.exploded"
fi
if [ -f "$TOMCAT_BASE/webapps/$APP_NAME.war" ]; then
  mv "$TOMCAT_BASE/webapps/$APP_NAME.war" "$BACKUP_DIR/$APP_NAME.war"
  say "已移走原有 $APP_NAME.war 到 $BACKUP_DIR/$APP_NAME.war（改用展开目录部署，避免 Tomcat 再从 WAR 重新解压覆盖）"
fi
if [ -n "$DIR_SRC" ]; then
  say "部署展开目录 $APP_NAME/（上下文路径 /$APP_NAME/）"
  mkdir -p "$TOMCAT_BASE/webapps/$APP_NAME"
  cp -a "$DIR_SRC/." "$TOMCAT_BASE/webapps/$APP_NAME/"
  say "已部署 $TOMCAT_BASE/webapps/$APP_NAME/"
elif [ -f "$WAR_SRC" ]; then
  say "部署 WAR 为 $APP_NAME.war（上下文路径 /$APP_NAME/）"
  cp "$WAR_SRC" "$TOMCAT_BASE/webapps/$APP_NAME.war"
  chmod 644 "$TOMCAT_BASE/webapps/$APP_NAME.war"
  say "已部署 $TOMCAT_BASE/webapps/$APP_NAME.war"
else
  die "部署内容不存在：$SRC_DIR/$APP_NAME/ 与 $SRC_DIR/$APP_NAME.war 均未找到"
fi

# ---------- 5. 生成/保留配置文件 ----------
CONF_READY=1
if [ -f "$CONF_FILE" ]; then
  say "保留已有配置 $CONF_FILE"
  if grep -Eq '^db\.(url=.*127\.0\.0\.1|user=ledger)' "$CONF_FILE" 2>/dev/null; then
    warn "检测到 $CONF_FILE 还是模板占位值（127.0.0.1 / ledger），请改成实际数据库地址与账号，否则无法连接 Oracle"
  fi
elif [ -d "$CONF_DIR" ] && [ -w "$CONF_DIR" ]; then
  install -m 640 "$CONF_TEMPLATE" "$CONF_FILE"
  # root 运行时把配置交给 Tomcat 目录属主，避免 Tomcat 用户读不到
  if [ "$IS_ROOT" -eq 1 ]; then
    WEB_OWNER="$(stat -c '%U:%G' "$TOMCAT_BASE/webapps" 2>/dev/null || true)"
    [ -n "$WEB_OWNER" ] && chown "$WEB_OWNER" "$CONF_FILE" 2>/dev/null || true
  fi
  if [ "$CONF_TEMPLATE" != "$SCRIPT_DIR/personal-ledger.properties.example" ]; then
    say "已生成 $CONF_FILE（使用包内已填好的数据库配置）"
  else
    say "已生成 $CONF_FILE（请修改 db.url / db.user / db.password）"
  fi
  grep -E '^(db\.url|db\.user)=' "$CONF_FILE" 2>/dev/null | sed 's/^/        /' || true
else
  # conf 目录不可写（如发行版包安装时 conf 属 root）：改写到 CATALINA_BASE（或家目录），
  # 并用 -Dledger.config=... 告诉应用（写入 $CATALINA_BASE/bin/setenv.sh，Tomcat 启动时会自动 source）。
  CONF_READY=0
  FALLBACK_CONF=""
  if [ -w "$TOMCAT_BASE" ]; then
    FALLBACK_CONF="$TOMCAT_BASE/personal-ledger.properties"
  elif [ -w "$HOME" ]; then
    FALLBACK_CONF="$HOME/personal-ledger.properties"
  fi
  if [ -n "$FALLBACK_CONF" ]; then
    [ -f "$FALLBACK_CONF" ] || install -m 600 "$CONF_TEMPLATE" "$FALLBACK_CONF"
    CONF_FILE="$FALLBACK_CONF"
    SETENV="$TOMCAT_BASE/bin/setenv.sh"
    if [ -d "$TOMCAT_BASE/bin" ] && [ -w "$TOMCAT_BASE/bin" ]; then
      if [ ! -f "$SETENV" ]; then
        printf '#!/bin/sh\n' > "$SETENV"
        chmod +x "$SETENV" 2>/dev/null || true
      fi
      if ! grep -q "Dledger.config=" "$SETENV" 2>/dev/null; then
        printf '\nJAVA_OPTS="$JAVA_OPTS -Dledger.config=%s"\n' "$CONF_FILE" >> "$SETENV"
        say "已生成 $CONF_FILE，并写入 $SETENV（-Dledger.config）"
        CONF_READY=1
      else
        say "已生成 $CONF_FILE；$SETENV 已有 -Dledger.config，按需改成 $CONF_FILE"
        CONF_READY=1
      fi
    else
      warn "已生成配置 $CONF_FILE，但 $TOMCAT_BASE/bin 不可写，无法自动写 setenv.sh"
      warn "请管理员在 Tomcat 启动参数里加：-Dledger.config=$CONF_FILE（或把该文件放到 $CONF_DIR/personal-ledger.properties）"
    fi
  else
    warn "无法创建配置文件：当前用户 $RUN_USER 对 $CONF_DIR、$TOMCAT_BASE、$HOME 都没有写权限"
    warn "请让管理员补一份配置：install -m 640 '$SCRIPT_DIR/personal-ledger.properties.example' '$CONF_DIR/personal-ledger.properties'"
  fi
fi

# ---------- 6. 复制 JDBC 驱动到 Tomcat lib（可选，JNDI 用） ----------
if [ -f "$SRC_DIR/lib/ojdbc8.jar" ] && [ -d "$TOMCAT_HOME/lib" ]; then
  if [ -f "$TOMCAT_HOME/lib/ojdbc8.jar" ]; then
    : # 已存在
  elif [ -w "$TOMCAT_HOME/lib" ]; then
    cp "$SRC_DIR/lib/ojdbc8.jar" "$TOMCAT_HOME/lib/ojdbc8.jar"
    chmod 644 "$TOMCAT_HOME/lib/ojdbc8.jar"
    say "已复制 ojdbc8.jar 到 $TOMCAT_HOME/lib（JNDI 连接池可选使用）"
  else
    say "跳过复制 ojdbc8.jar 到 $TOMCAT_HOME/lib（当前用户无写权限；应用已自带驱动，直连模式不受影响；日后用 JNDI 连接池时由管理员 cp 过去即可）"
  fi
fi

echo
say "部署完成。接下来："
if [ "$CONF_READY" -eq 1 ]; then
  echo "  1) 确认配置：$CONF_FILE（核对 db.url / db.user / db.password）"
  echo "       vi $CONF_FILE"
else
  echo "  1) 配置尚未生成，请按上面提示由管理员创建 $CONF_DIR/personal-ledger.properties"
fi
echo "  2) 重启 Tomcat（以 Tomcat 运行用户执行，无需 sudo；端口调整需重启后生效）："
echo "       $TOMCAT_BASE/bin/shutdown.sh ; sleep 2 ; $TOMCAT_BASE/bin/startup.sh"
echo "     （若 bin 下没有 shutdown.sh/startup.sh，改用 bin/catalina.sh stop/start，或 systemctl restart tomcat）"
echo "  3) 验证：curl -s http://127.0.0.1:${PORT_HINT}/$APP_NAME/api/health"
echo "  4) 浏览器访问 http://服务器IP:${PORT_HINT}/$APP_NAME/ ，首次会引导创建管理员"
echo "     （原 webapps/ROOT 未改动；若想用根路径访问，可把 webapps/xfbiderjc 改名为 ROOT 并移走 ROOT.war 后重启）"
echo

# ---------- 7. 可选重启 ----------
if [ "${1:-}" = "--restart" ]; then
  say "按 --restart 参数重启 Tomcat"
  BIN_DIR=""
  for bd in "${TOMCAT_BIN:-}" "$TOMCAT_BASE/bin" "$TOMCAT_HOME/bin"; do
    [ -n "$bd" ] || continue
    if [ -f "$bd/shutdown.sh" ] || [ -f "$bd/startup.sh" ] || [ -f "$bd/catalina.sh" ]; then
      BIN_DIR="$bd"
      break
    fi
  done

  if [ -n "$BIN_DIR" ]; then
    # 停止（不要求 +x 权限，用 sh 执行；优先 shutdown.sh，其次 catalina.sh stop）
    if [ -f "$BIN_DIR/shutdown.sh" ]; then
      say "停止 Tomcat：sh $BIN_DIR/shutdown.sh"
      CATALINA_HOME="$TOMCAT_HOME" CATALINA_BASE="$TOMCAT_BASE" sh "$BIN_DIR/shutdown.sh" 2>/dev/null || true
    elif [ -f "$BIN_DIR/catalina.sh" ]; then
      say "停止 Tomcat：sh $BIN_DIR/catalina.sh stop"
      CATALINA_HOME="$TOMCAT_HOME" CATALINA_BASE="$TOMCAT_BASE" sh "$BIN_DIR/catalina.sh" stop 2>/dev/null || true
    else
      warn "$BIN_DIR 下没有 shutdown.sh / catalina.sh，无法自动停止；若 Tomcat 正在运行请手动停止"
    fi
    sleep 3

    # 启动（优先 startup.sh，其次 catalina.sh start）
    RESTART_OK=0
    if [ -f "$BIN_DIR/startup.sh" ]; then
      say "启动 Tomcat：sh $BIN_DIR/startup.sh"
      if CATALINA_HOME="$TOMCAT_HOME" CATALINA_BASE="$TOMCAT_BASE" sh "$BIN_DIR/startup.sh"; then RESTART_OK=1; fi
    elif [ -f "$BIN_DIR/catalina.sh" ]; then
      say "启动 Tomcat：sh $BIN_DIR/catalina.sh start"
      if CATALINA_HOME="$TOMCAT_HOME" CATALINA_BASE="$TOMCAT_BASE" sh "$BIN_DIR/catalina.sh" start; then RESTART_OK=1; fi
    fi
    if [ "$RESTART_OK" -eq 1 ]; then
      say "已执行启动脚本；稍等几秒后验证：curl -s http://127.0.0.1:${PORT_HINT}/$APP_NAME/api/health"
      say "若启动失败，查看日志：$TOMCAT_BASE/logs/catalina.out（常见为 JAVA_HOME 未设置）"
    else
      warn "启动脚本执行失败（常见原因：未设置 JAVA_HOME、脚本无执行权限或端口被占用）"
      warn "请查看 $TOMCAT_BASE/logs/catalina.out，或手动启动；也可指定脚本目录：TOMCAT_BIN=/你的/tomcat/bin bash deploy/tomcat/install.sh --restart"
    fi
  else
    warn "在 $TOMCAT_BASE/bin（及 $TOMCAT_HOME/bin）未找到 shutdown.sh / startup.sh / catalina.sh"
    if [ -d "$TOMCAT_BASE/bin" ]; then
      warn "$TOMCAT_BASE/bin 现有文件："
      (ls -la "$TOMCAT_BASE/bin" 2>/dev/null | head -20 || true) | sed 's/^/      /' >&2
    else
      warn "目录 $TOMCAT_BASE/bin 不存在（该目录可能不是完整的 Tomcat，或启停脚本在别处）"
    fi
    warn "当前运行的 Tomcat 进程（从命令行可看出真实 catalina.home / catalina.base）："
    (ps -ef | grep -E '[c]atalina|[o]rg\.apache\.catalina\.startup\.Bootstrap' || true) | sed 's/^/      /' >&2
    warn "请手动重启："
    warn "  · 标准 Tomcat：/你的tomcat/bin/shutdown.sh; sleep 2; /你的tomcat/bin/startup.sh（无执行权限则前面加 sh）"
    warn "  · 仅 catalina.sh：/你的tomcat/bin/catalina.sh stop; sleep 2; /你的tomcat/bin/catalina.sh start"
    warn "  · systemd 托管：systemctl restart tomcat（或 tomcat9）"
    warn "  · 或指定脚本目录重跑：TOMCAT_BIN=/实际的/tomcat/bin bash deploy/tomcat/install.sh --restart"
  fi
fi
