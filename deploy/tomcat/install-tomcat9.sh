#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 个人资金台账管家 · 补装 Tomcat 9 程序（Tomcat 9.x，勿用 10/11）
#
# 适用场景：现有目录（如 /opt/tomcat）只有 conf/、webapps/ 等实例配置，
# 缺少 bin/、lib/ 等 Tomcat 程序文件；或需要在一台新机器上装 Tomcat 9。
#
# 用法（tomcat 用户直接执行，不需要 root）：
#   bash deploy/tomcat/install-tomcat9.sh
#   bash deploy/tomcat/install-tomcat9.sh --dir /opt/tomcat
#   TOMCAT_TARBALL=/tmp/apache-tomcat-9.0.98.tar.gz bash deploy/tomcat/install-tomcat9.sh
#   TOMCAT_VERSION=9.0.98 bash deploy/tomcat/install-tomcat9.sh
#
# 可选环境变量：
#   TOMCAT_TARGET      安装目录，默认 /opt/tomcat（--dir 可覆盖）
#   TOMCAT_VERSION     Tomcat 9 版本号，默认 9.0.98
#   TOMCAT_TARBALL     本地离线包路径（apache-tomcat-9.x.tar.gz）；设置后不联网下载
#   TOMCAT_DOWNLOAD_URL 自定义下载地址（覆盖默认的 archive/dlcdn 地址）
#   TOMCAT_FORCE=1     即使目标已有 bin/catalina.sh 也继续补齐缺失文件（同样不覆盖已有文件）
#
# 行为：
#   - 已有目录：只补充缺失的 bin/、lib/、conf/ 等文件以及 logs|temp|work 目录，
#     不覆盖已有 conf/server.xml、webapps/ 中的任何应用；不复制发行版自带的
#     examples/manager/docs 等示例应用
#   - 新目录：解压一份完整的 Tomcat 9（含默认 conf/lib/bin），webapps、logs、temp、work 就绪
#   - 不修改端口、不改配置；端口与 WAR 部署交给 deploy/tomcat/install.sh
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOM_V="9.0.98"
TARGET="${TOMCAT_TARGET:-/opt/tomcat}"
TARBALL="${TOMCAT_TARBALL:-}"
DL_URL="${TOMCAT_DOWNLOAD_URL:-}"
FORCE="${TOMCAT_FORCE:-0}"

say()  { printf '\033[1;36m[tomcat9]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[tomcat9]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[tomcat9]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,29p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) [ $# -ge 2 ] || die "--dir 需要一个目录参数"; TARGET="$2"; shift 2 ;;
    --tarball) [ $# -ge 2 ] || die "--tarball 需要一个文件参数"; TARBALL="$2"; shift 2 ;;
    --version) [ $# -ge 2 ] || die "--version 需要一个版本号"; TOM_V="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数：$1（用 --help 查看用法）" ;;
  esac
done

TARGET="${TARGET%/}"
[ -n "$TARGET" ] && [ "$TARGET" != "/" ] || die "安装目录不合法：'${TARGET:-}'"
case "$TOM_V" in ''|*[!0-9.]*) die "TOMCAT_VERSION 格式不正确：$TOM_V" ;; esac
TOM_MAJOR="${TOM_V%%.*}"

# ---------- 1. 权限检查 ----------
if [ -e "$TARGET" ] && [ ! -d "$TARGET" ]; then
  die "$TARGET 已存在但不是目录，请换一个 --dir"
fi
if [ ! -d "$TARGET" ]; then
  mkdir -p "$TARGET" 2>/dev/null || die "无法创建目录 $TARGET（当前用户 $(id -un)）。请改用有写权限的目录：--dir \$HOME/tomcat，或让管理员创建并 chown"
fi
[ -w "$TARGET" ] || die "当前用户 $(id -un) 对 $TARGET 没有写权限。请用 Tomcat 运行用户执行（如 tomcat），或由管理员 chown $TARGET"

if [ -f "$TARGET/bin/catalina.sh" ] && [ "$FORCE" != "1" ]; then
  say "检测到 $TARGET/bin/catalina.sh，Tomcat 程序已存在，无需补装。"
  say "如需补齐缺失文件：TOMCAT_FORCE=1 bash $0 --dir $TARGET（不会覆盖已有文件）"
  exit 0
fi

# 优先使用部署包内置的同版本离线包（deploy/tomcat/apache-tomcat-9.0.98.tar.gz）
if [ -z "$TARBALL" ]; then
  for cand in "$SCRIPT_DIR/apache-tomcat-${TOM_V}.tar.gz"; do
    if [ -f "$cand" ]; then TARBALL="$cand"; break; fi
  done
fi

# ---------- 2. 获取 Tomcat 发行包 ----------
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/tomcat9-stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

# 在包所在目录用相对文件名调用 tar，兼容 Git Bash 等环境（避免把 C: 当远程主机）
tar_list()   { (cd "$(dirname "$1")" && tar -tzf "$(basename "$1")"); }
tar_unpack() { (cd "$(dirname "$1")" && tar -xzf "$(basename "$1")" -C "$2"); }

if [ -n "$TARBALL" ]; then
  [ -f "$TARBALL" ] || die "本地离线包不存在：$TARBALL"
  ARCHIVE="$TARBALL"
  say "使用本地离线包：$ARCHIVE"
else
  PKG="apache-tomcat-${TOM_V}.tar.gz"
  DEFAULT_URLS="https://archive.apache.org/dist/tomcat/tomcat-${TOM_MAJOR}/v${TOM_V}/bin/${PKG}
https://dlcdn.apache.org/tomcat/tomcat-${TOM_MAJOR}/v${TOM_V}/bin/${PKG}"
  if [ -n "$DL_URL" ]; then
    URLS="$DL_URL"
  else
    URLS="$DEFAULT_URLS"
  fi

  ARCHIVE="$STAGE/$PKG"
  DOWNLOADED=0
  for url in $URLS; do
    say "下载 Tomcat ${TOM_V}：$url"
    if command -v curl >/dev/null 2>&1; then
      if curl -fL --connect-timeout 15 --max-time 300 -o "$ARCHIVE" "$url" && tar_list "$ARCHIVE" >/dev/null 2>&1; then
        DOWNLOADED=1; break
      fi
    elif command -v wget >/dev/null 2>&1; then
      if wget -T 30 -t 2 -O "$ARCHIVE" "$url" && tar_list "$ARCHIVE" >/dev/null 2>&1; then
        DOWNLOADED=1; break
      fi
    else
      die "系统没有 curl 或 wget，无法下载。请从其他机器拷 apache-tomcat-${TOM_V}-9.0.x 的 bin/apache-tomcat-${TOM_V}.tar.gz 到本机，再执行：TOMCAT_TARBALL=/路径/${PKG} bash deploy/tomcat/install-tomcat9.sh"
    fi
    rm -f "$ARCHIVE"
  done
  [ "$DOWNLOADED" -eq 1 ] || die "下载 Tomcat ${TOM_V} 失败（内网可能无法访问外网）。请从可联网机器下载 apache-tomcat-${TOM_V}.tar.gz（Tomcat 官网 / 镜像 / 已有安装包），上传到本机后执行：TOMCAT_TARBALL=/路径/apache-tomcat-${TOM_V}.tar.gz bash deploy/tomcat/install-tomcat9.sh"
fi

tar_list "$ARCHIVE" >/dev/null 2>&1 || die "不是有效的 tar.gz 文件：$ARCHIVE"
tar_unpack "$ARCHIVE" "$STAGE" || die "解压失败：$ARCHIVE（磁盘空间不足？）"

SRC=""
for d in "$STAGE"/*/; do
  [ -d "$d" ] || continue
  if [ -f "$d/bin/catalina.sh" ]; then SRC="${d%/}"; break; fi
done
[ -n "$SRC" ] || die "$ARCHIVE 里没有找到 bin/catalina.sh，确认下载的是 Tomcat 9 的 apache-tomcat-*.tar.gz 发行包"
say "已解压 Tomcat 发行包（$(basename "$SRC")）"

# ---------- 3. 合并/安装到目标目录（绝不覆盖已有文件） ----------
# 递归补充：目标缺失才复制；目标已有同名文件/目录则保留目标内容，仅递归补充其下缺失项
copy_missing() {
  local src="$1" dst="$2" item base
  mkdir -p "$dst"
  for item in "$src"/* "$src"/.[!.]* "$src"/..?*; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    base="$(basename "$item")"
    if [ ! -e "$dst/$base" ] && [ ! -L "$dst/$base" ]; then
      cp -a "$item" "$dst/$base"
      COPIED=$((COPIED + 1))
    elif [ -d "$item" ] && [ -d "$dst/$base" ]; then
      copy_missing "$item" "$dst/$base"
    fi
  done
}

COPIED=0
if [ -z "$(ls -A "$TARGET" 2>/dev/null)" ]; then
  # 目标是空目录：安装完整发行版，但 webapps 只保留默认 ROOT
  # （不复制 examples/docs/manager/host-manager 等示例与管理应用，生产不需要且更安全）
  for item in "$SRC"/* "$SRC"/.[!.]* "$SRC"/..?*; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    base="$(basename "$item")"
    case "$base" in
      webapps)
        mkdir -p "$TARGET/webapps"
        [ -d "$item/ROOT" ] && cp -a "$item/ROOT" "$TARGET/webapps/ROOT"
        ;;
      logs|temp|work)
        mkdir -p "$TARGET/$base"
        ;;
      *)
        cp -a "$item" "$TARGET/$base"
        ;;
    esac
  done
  for d in webapps logs temp work; do [ -d "$TARGET/$d" ] || mkdir -p "$TARGET/$d"; done
  say "已安装完整 Tomcat ${TOM_V} 到空目录 $TARGET（webapps 只保留 ROOT，未安装示例/管理应用）"
else
  # 目标已有内容（典型：只有 conf/webapps 的 CATALINA_BASE 实例目录）：
  # 只补缺失程序文件，不动已有配置与 webapps 里的应用
  for item in "$SRC"/* "$SRC"/.[!.]* "$SRC"/..?*; do
    [ -e "$item" ] || [ -L "$item" ] || continue
    base="$(basename "$item")"
    case "$base" in
      webapps)
        [ -d "$TARGET/webapps" ] || mkdir -p "$TARGET/webapps"
        ;;  # 不往已有实例里塞示例/管理应用，也不覆盖已有应用
      logs)    [ -d "$TARGET/logs" ] || mkdir -p "$TARGET/logs" ;;
      temp)    [ -d "$TARGET/temp" ] || mkdir -p "$TARGET/temp" ;;
      work)    [ -d "$TARGET/work" ] || mkdir -p "$TARGET/work" ;;
      *)
        if [ ! -e "$TARGET/$base" ] && [ ! -L "$TARGET/$base" ]; then
          cp -a "$item" "$TARGET/$base"
          COPIED=$((COPIED + 1))
        elif [ -d "$item" ] && [ -d "$TARGET/$base" ]; then
          copy_missing "$item" "$TARGET/$base"
        fi
        ;;
    esac
  done
  [ -d "$TARGET/webapps" ] || mkdir -p "$TARGET/webapps"
  for d in logs temp work; do [ -d "$TARGET/$d" ] || mkdir -p "$TARGET/$d"; done
  say "已补充缺失文件到已有目录 $TARGET（新增 $COPIED 项；已有 conf/server.xml 与 webapps 未改动）"
fi

chmod +x "$TARGET"/bin/*.sh 2>/dev/null || true

# ---------- 4. 校验与后续提示 ----------
MISSING=""
for f in bin/catalina.sh bin/startup.sh bin/shutdown.sh lib/servlet-api.jar conf/server.xml conf/web.xml; do
  [ -e "$TARGET/$f" ] || MISSING="$MISSING $f"
done
if [ -n "$MISSING" ]; then
  warn "补装后仍缺少：$MISSING"
  warn "请确认发行包完整（apache-tomcat-9.x.tar.gz），或手动检查 $TARGET"
  exit 1
fi
say "Tomcat 9 程序就绪：$TARGET（catalina.sh / lib / conf 已校验）"

# JDK 提示（不自动改环境）
JAVA_BIN=""
if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ]; then
  JAVA_BIN="$JAVA_HOME/bin/java"
elif command -v java >/dev/null 2>&1; then
  JAVA_BIN="$(command -v java)"
fi
if [ -n "$JAVA_BIN" ]; then
  say "已检测到 Java：$JAVA_BIN（$("$JAVA_BIN" -version 2>&1 | head -1)）"
  if [ -z "${JAVA_HOME:-}" ]; then
    warn "未设置 JAVA_HOME。若启动脚本报找不到 Java，可执行："
    warn "  echo 'export JAVA_HOME=${JAVA_BIN%/bin/java}' >> $TARGET/bin/setenv.sh"
  fi
else
  warn "未检测到 java，请先安装 JDK 8+ 并设置 JAVA_HOME，再把 JAVA_HOME 写入 $TARGET/bin/setenv.sh"
fi
echo
say "后续步骤："
echo "  1) 手动启停（先确认 conf/server.xml 端口与你预期一致，install.sh 会调整为 8888）："
echo "       sh $TARGET/bin/shutdown.sh 2>/dev/null; sleep 2; sh $TARGET/bin/startup.sh"
echo "     日志：$TARGET/logs/catalina.out"
echo "  2) 部署应用（回到解压后的部署包目录执行，会部署 WAR 并把端口改为 8888）："
echo "       bash deploy/tomcat/install.sh --restart"
echo "  3) 验证：curl -s http://127.0.0.1:8888/xfbiderjc/api/health"
