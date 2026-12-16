#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# 个人资金台账管家 · Linux 安装脚本（systemd）
#
# 用法（在解压后的项目根目录执行）：
#   sudo bash deploy/linux/install.sh
#
# 做三件事：
#   1. 把程序文件安装到 /opt/personal-ledger（保留已有 .env 与数据）
#   2. 创建系统用户 ledger、数据目录 /var/lib/personal-ledger
#   3. npm ci --omit=dev 安装生产依赖，写入并启用 systemd 服务
#
# 不会自动启动服务；脚本结束后请按提示编辑 .env、初始化数据库，再
#   sudo systemctl start personal-ledger
# 升级时重跑本脚本即可（不会覆盖 .env 和数据库数据）。
# ---------------------------------------------------------------------------
set -euo pipefail

APP_DIR="/opt/personal-ledger"
DATA_DIR="/var/lib/personal-ledger"
SERVICE_NAME="personal-ledger"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

say()  { printf '\033[1;36m[install]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[install]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[install]\033[0m %s\n' "$*" >&2; exit 1; }

[ "${EUID:-$(id -u)}" -eq 0 ] || die "请用 root 运行：sudo bash deploy/linux/install.sh"
[ -f "$SRC_DIR/package.json" ] || die "找不到项目文件：$SRC_DIR/package.json"

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || die "未找到 node，请先安装 Node.js 18.17+（推荐 20 LTS）"
case "$NODE_BIN" in
  /root/*|/home/*)
    die "检测到 node 位于 $NODE_BIN（nvm/用户目录），systemd 服务用户 ledger 无法访问；请安装系统级 Node.js（如 NodeSource 的 /usr/bin/node）后重试" ;;
esac
NODE_OK="$("$NODE_BIN" -e "const v=process.versions.node.split('.').map(Number);process.stdout.write((v[0]>18||(v[0]===18&&v[1]>=17))?'1':'0')")"
[ "$NODE_OK" = "1" ] || die "Node.js 版本过低（当前 $("$NODE_BIN" -v)），需要 >= 18.17"
command -v npm >/dev/null 2>&1 || die "未找到 npm，请安装完整 Node.js（含 npm）"

if ! command -v systemctl >/dev/null 2>&1; then
  warn "系统没有 systemctl，将只安装文件、不注册服务"
fi

if ! id -u ledger >/dev/null 2>&1; then
  say "创建系统用户 ledger"
  useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin ledger
fi

say "安装程序文件到 $APP_DIR"
install -d -m 755 "$APP_DIR"

if [ "$SRC_DIR" != "$APP_DIR" ]; then
  for item in server public sql scripts package.json package-lock.json CHANGELOG.md README-LINUX.md .env.example; do
    [ -e "$SRC_DIR/$item" ] || continue
    rm -rf "${APP_DIR:?}/$item"
    cp -a "$SRC_DIR/$item" "$APP_DIR/$item"
  done
  install -d -m 755 "$APP_DIR/deploy/linux"
  cp -a "$SRC_DIR/deploy/linux/." "$APP_DIR/deploy/linux/"
fi

# .env：首次安装从模板生成；已存在则原样保留
if [ ! -f "$APP_DIR/.env" ]; then
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  sed -i 's/^NODE_ENV=.*/NODE_ENV=production/' "$APP_DIR/.env"
  say "已生成 $APP_DIR/.env（首次安装，稍后需填写数据库密码）"
else
  say "检测到已有 $APP_DIR/.env，保持不动"
fi

say "安装生产依赖（npm ci --omit=dev，不下载 Electron）"
(cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund)

say "设置权限与数据目录"
install -d -m 750 -o ledger -g ledger "$DATA_DIR"
chown -R root:root "$APP_DIR"
chown root:ledger "$APP_DIR/.env"
chmod 640 "$APP_DIR/.env"

if command -v systemctl >/dev/null 2>&1; then
  say "写入 systemd 服务 /etc/systemd/system/${SERVICE_NAME}.service"
  sed -e "s#__NODE__#$NODE_BIN#g" \
      -e "s#__APP_DIR__#$APP_DIR#g" \
      -e "s#__DATA_DIR__#$DATA_DIR#g" \
      "$APP_DIR/deploy/linux/personal-ledger.service" > "/etc/systemd/system/${SERVICE_NAME}.service"
  chmod 644 "/etc/systemd/system/${SERVICE_NAME}.service"
  systemctl daemon-reload
  systemctl enable "$SERVICE_NAME" >/dev/null 2>&1 || true
fi

echo
say "安装完成。接下来："
echo "  1) 编辑配置（填 DB_PASSWORD，按需改 PORT / HOST / SESSION_SECURE）："
echo "       sudo nano $APP_DIR/.env"
echo "  2) 初始化 MySQL（首次部署；先改 sql/init-user.sql 里的密码）："
echo "       sudo mysql < $APP_DIR/sql/init-user.sql"
echo "       sudo mysql < $APP_DIR/sql/schema.sql"
echo "     （也可以不手动导表：数据库账号配好后，应用启动时会自动建表）"
echo "  3) 启动服务："
echo "       sudo systemctl start $SERVICE_NAME"
echo "       sudo systemctl status $SERVICE_NAME"
echo "       curl http://127.0.0.1:3000/api/health"
echo "  4) 配置 Nginx / 防火墙 / 首次创建管理员，详见 $APP_DIR/README-LINUX.md"
echo

if [ "${1:-}" = "--start" ]; then
  if command -v systemctl >/dev/null 2>&1; then
    say "按 --start 参数启动服务"
    systemctl restart "$SERVICE_NAME"
    systemctl --no-pager --full status "$SERVICE_NAME" || true
  fi
fi
