# 个人资金台账管家 · Linux 部署说明

本包是可直接部署到 Linux 服务器的完整项目包（Node.js + MySQL 8 + Express + 原生前端），已包含：

```
personal-ledger/
├── package.json / package-lock.json   # 依赖清单（生产环境不需要 Electron）
├── server/                            # Express 服务端（API、权限、备份、更新检查）
├── public/                            # 前端静态页面与资源
├── sql/
│   ├── schema.sql                     # 建库建表 SQL（结构版本 v3）
│   └── init-user.sql                  # 建库 + 专用 MySQL 账号 + 授权
├── scripts/                           # 初始化、备份、检查等命令行脚本
├── deploy/linux/
│   ├── install.sh                     # 一键安装到 /opt/personal-ledger 并注册 systemd
│   ├── personal-ledger.service        # systemd 单元模板
│   └── nginx-ledger.conf              # Nginx 反向代理示例
├── .env.example                       # 环境变量模板
├── CHANGELOG.md                       # 更新日志（应用内「版本与更新」会读取）
└── README-LINUX.md                    # 本文件
```

> 本包不包含 `node_modules`、桌面壳（Electron）、iOS 工程、历史打包产物，部署时用 `npm ci --omit=dev` 只装生产依赖（express、mysql2）。

---

## 一、环境要求

| 组件 | 要求 | 说明 |
|---|---|---|
| 系统 | Linux x86_64 / arm64 | Ubuntu 22.04+、Debian 12+、Rocky/Alma 9 等均可 |
| Node.js | **>= 18.17**（推荐 20 LTS） | 需要带 npm |
| MySQL | **8.0+** | 代码使用 `utf8mb4_0900_ai_ci`、JSON 函数，不支持 MariaDB 5.x |
| Nginx | 可选 | 用于 80/443 反向代理和 HTTPS |

### 安装 Node.js 20（Ubuntu / Debian 示例）

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v && npm -v
```

Rocky / Alma / CentOS Stream：

```bash
curl -fsSL https://rpm.nodesource.com/setup_20.x | sudo bash -
sudo dnf install -y nodejs
```

### 安装 MySQL 8

Ubuntu / Debian：

```bash
sudo apt-get update
sudo apt-get install -y mysql-server
sudo systemctl enable --now mysql
```

Rocky / Alma 9：

```bash
sudo dnf install -y mysql-server
sudo systemctl enable --now mysqld
```

确认服务名与版本：`systemctl status mysql`（RHEL 系为 `mysqld`）、`mysql --version`。

---

## 二、快速部署（推荐）

把 `personal-ledger-linux-1.5.1.tar.gz` 上传到服务器，例如 `/tmp/`：

```bash
cd /tmp
tar -xzf personal-ledger-linux-1.5.1.tar.gz
cd personal-ledger

# 安装到 /opt/personal-ledger：复制文件、建 ledger 用户、npm ci --omit=dev、注册 systemd
sudo bash deploy/linux/install.sh
```

脚本会创建：

- 程序目录：`/opt/personal-ledger`
- 运行用户：系统用户 `ledger`（无登录 shell）
- 数据目录：`/var/lib/personal-ledger`（自动备份文件默认放这里）
- 服务单元：`/etc/systemd/system/personal-ledger.service`

> 脚本**不会**覆盖已有的 `/opt/personal-ledger/.env`，升级时重跑同一脚本即可。

然后依次完成下面三节：**初始化数据库 → 修改 .env → 启动服务**。

---

## 三、初始化数据库（SQL）

### 1. 新建数据库与专用账号

编辑 `sql/init-user.sql`，把其中 4 处 `ChangeThis_Ledger_Pwd_2026` 改成你的强密码（必须与后面 `.env` 的 `DB_PASSWORD` 一致）：

```bash
nano /opt/personal-ledger/sql/init-user.sql
sudo mysql < /opt/personal-ledger/sql/init-user.sql
```

> Ubuntu/Debian 默认 root 走 `auth_socket`，直接用 `sudo mysql` 即可；
> 其他发行版或已设置 root 密码：`mysql -u root -p < ...`。

脚本会创建数据库 `personal_ledger`（`utf8mb4_0900_ai_ci`）、账号 `'ledger'@'127.0.0.1'` 与 `'ledger'@'localhost'`，并授予该库全部权限。Linux 上服务通过 `127.0.0.1` 连接，因此不需要开放 MySQL 的 3306 到公网。

### 2. 导入表结构

```bash
sudo mysql < /opt/personal-ledger/sql/schema.sql
```

`schema.sql` 会创建 `app_meta`、`app_user`、`user_session`、`ledger_state`、`doc_item`、`calendar_event`、`change_log` 共 7 张表，并写入 `schema_version = 3`。

> 说明：不手动执行这一步也可以——只要 `.env` 的数据库账号能连上，应用启动时会自动建库建表并执行结构迁移（幂等）。但建议首次部署明确导入一次，便于确认权限无误。
>
> 若要把数据库名改成其他名字（而不是 `personal_ledger`），需要同时修改：`sql/init-user.sql`、`sql/schema.sql`、`.env` 里的 `DB_NAME`。

### 3. 检查连接

```bash
mysql -h 127.0.0.1 -u ledger -p -e "USE personal_ledger; SHOW TABLES;"
```

---

## 四、配置 `.env`

```bash
sudo nano /opt/personal-ledger/.env
```

最少需要改这几项：

```ini
PORT=3000
HOST=127.0.0.1            # 走 Nginx 反代时只监听本机；直连访问则改 0.0.0.0

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=ledger
DB_PASSWORD=你的强密码     # 与 sql/init-user.sql 一致
DB_NAME=personal_ledger

SESSION_SECURE=false       # 启用 HTTPS 后改为 true
NODE_ENV=production

BACKUP_ENABLED=true
BACKUP_TIME=03:00
BACKUP_KEEP=14
# 备份目录默认是 /var/lib/personal-ledger/backups（systemd 设置了 LEDGER_HOME）
# 若 mysqldump 不在 PATH：MYSQL_BIN_DIR=/usr/bin
```

文件权限保持 `640 root:ledger`（`install.sh` 已设置），不要让它对其他用户可读。

---

## 五、启动服务

```bash
sudo systemctl start personal-ledger
sudo systemctl status personal-ledger --no-pager
sudo journalctl -u personal-ledger -f --no-pager   # 查看日志
```

检查健康接口：

```bash
curl -s http://127.0.0.1:3000/api/health
```

正常应返回 JSON，包含 `"ok":true`、`"version":"1.5.1"`、`"schemaVersion":"3"`、MySQL 版本与用户/文档数量。

常用命令：

| 操作 | 命令 |
|---|---|
| 启动 / 停止 / 重启 | `sudo systemctl start/stop/restart personal-ledger` |
| 开机自启 | `sudo systemctl enable personal-ledger`（安装脚本已默认启用） |
| 查看日志 | `sudo journalctl -u personal-ledger -n 100 --no-pager` |
| 修改配置后生效 | 改 `.env` 后 `sudo systemctl restart personal-ledger` |

### 首次访问：创建管理员

浏览器打开 `http://服务器IP:3000`（或稍后配置的域名），首次进入会显示「初始化管理员」：设置用户名（2-32 位）和符合密码复杂度规则的密码（默认至少 8 位，含小写字母和数字），创建后即为管理员，可再在「设置 → 用户管理」里建普通用户并逐个配置权限。

> 安全提醒：默认密码规则为至少 8 位、需包含小写字母和数字，可在「设置 → 账户与数据 → 密码复杂度」调严。**不要把 3000 端口直接暴露在公网**；建议只通过 Nginx + HTTPS 访问，并配合安全组白名单 / 防火墙限制来源 IP，或加一层 Nginx Basic Auth / VPN。应用侧已有同 IP 连续 5 次失败锁定 60 秒的保护。

---

## 六、配置 Nginx 反向代理（可选但推荐）

```bash
sudo cp /opt/personal-ledger/deploy/linux/nginx-ledger.conf /etc/nginx/conf.d/personal-ledger.conf
sudo nano /etc/nginx/conf.d/personal-ledger.conf   # 改 server_name
sudo nginx -t && sudo systemctl reload nginx
```

生效后把 `.env` 里 `HOST=127.0.0.1`，重启服务，让 3000 只对本机开放。

HTTPS：

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d ledger.example.com
```

启用 HTTPS 后把 `.env` 改为 `SESSION_SECURE=true` 并重启服务。若证书/域名暂不可用，保持 `SESSION_SECURE=false`，否则 HTTP 下无法保持登录。

防火墙（按需）：

```bash
# Ubuntu ufw
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# 不需要开放 3000 和 3306

# RHEL 系 firewalld
sudo firewall-cmd --permanent --add-service=http --add-service=https && sudo firewall-cmd --reload
```

> SELinux 开启的 RHEL 系系统若 Nginx 反代报 502：执行 `sudo setsebool -P httpd_can_network_connect 1`。

---

## 七、数据备份与恢复

- 服务运行期间，每天 `BACKUP_TIME`（默认 03:00）之后自动调用 `mysqldump` 备份一次，保留最近 `BACKUP_KEEP`（默认 14）份；当天已备份则跳过，若启动时已过备份时间会补跑一次。
- 备份文件在 `/var/lib/personal-ledger/backups/`，文件名形如 `personal_ledger-20261216-030001.sql`。
- 也可手动备份：

```bash
sudo -u ledger env LEDGER_HOME=/var/lib/personal-ledger /usr/bin/node /opt/personal-ledger/scripts/backup.js
# 列出备份
sudo -u ledger env LEDGER_HOME=/var/lib/personal-ledger /usr/bin/node /opt/personal-ledger/scripts/backup.js list
```

- 恢复备份（先停服务，再导入，再启动）：

```bash
sudo systemctl stop personal-ledger
sudo mysql < /var/lib/personal-ledger/backups/personal_ledger-20261216-030001.sql
sudo systemctl start personal-ledger
```

备份文件包含完整数据（含用户账号、台账 JSON、文档、日程），请按敏感数据保管。

### 从 Windows 版本迁移已有数据

在 Windows 本机导出（或直接取项目 `backups/` 里的 `.sql`）：

```bat
mysqldump -u root -p --databases personal_ledger > ledger-data.sql
```

上传到 Linux 后导入（覆盖同名表）：

```bash
sudo mysql < ledger-data.sql
```

导入后原有用户名、数字密码、台账、权限配置全部保留，直接用原账号登录即可。

---

## 八、升级

有新版本时，上传并解压新包，重新执行安装脚本（会替换程序文件，保留 `.env` 和 `/var/lib/personal-ledger` 数据）：

```bash
cd /tmp && tar -xzf personal-ledger-linux-x.y.z.tar.gz && cd personal-ledger
sudo bash deploy/linux/install.sh
sudo systemctl restart personal-ledger
curl -s http://127.0.0.1:3000/api/health
```

数据库结构迁移会在启动时自动完成（幂等）。

---

## 九、常见问题排查

| 现象 | 排查 |
|---|---|
| `/api/health` 返回 `ok:false` / `DB_DOWN` | 看 `journalctl -u personal-ledger -n 50`；确认 MySQL 已启动、`DB_USER/DB_PASSWORD/DB_HOST` 正确；`mysql -h 127.0.0.1 -u ledger -p personal_ledger -e "SELECT 1"` |
| 服务起不来，日志 `EADDRINUSE` | 3000 端口被占：改 `.env` 的 `PORT`，或停掉占用进程 `ss -ltnp | grep 3000` |
| 自动备份失败 | 需要能执行 `mysqldump`：Ubuntu `sudo apt-get install -y mysql-client`（部分版本叫 `default-mysql-client`）；或在 `.env` 设置 `MYSQL_BIN_DIR`。已加 `--no-tablespaces`，专用账号无需全局 PROCESS 权限 |
| 登录后马上掉线 | 用 HTTP 访问却设置了 `SESSION_SECURE=true`；改回 `false` 重启，或启用 HTTPS |
| Nginx 502 | 确认服务运行且 `HOST`/`PORT` 与 `proxy_pass` 一致；RHEL 系检查 SELinux `httpd_can_network_connect` |
| 中文乱码 / MySQL 排序规则报错 | MySQL 版本需为 8.0+，库/表使用 `utf8mb4_0900_ai_ci`；连接配置已固定 `utf8mb4` |
| 时间差 8 小时 | 系统时区与 MySQL `time_zone` 不一致：`sudo timedatectl set-timezone Asia/Shanghai`，并在 MySQL 设置 `default-time-zone='+08:00'` 后重启 MySQL 与服务 |
| 应用内检查更新失败 | 服务器需能访问 `api.github.com`；受限网络可在 `.env` 配置 `GITHUB_TOKEN` 或忽略（不影响台账功能） |
| `install.sh` 报 node 在 `/root` 或 `/home` | 用 nvm 装的 Node 对服务用户 `ledger` 不可见；请按上文用 NodeSource / 系统包安装到 `/usr/bin/node`，或删掉 nvm 版后重装 |
| `npm ci` 下载慢或超时 | 临时切换国内镜像：`npm ci --omit=dev --registry=https://registry.npmmirror.com` |

---

## 十、手动部署（不用 install.sh 时）

```bash
sudo useradd --system --home-dir /var/lib/personal-ledger --shell /usr/sbin/nologin ledger
sudo mkdir -p /opt/personal-ledger /var/lib/personal-ledger
sudo cp -a . /opt/personal-ledger/
cd /opt/personal-ledger
sudo cp .env.example .env && sudo nano .env      # 改数据库、NODE_ENV=production
sudo npm ci --omit=dev --no-audit --no-fund
sudo chown -R root:root /opt/personal-ledger
sudo chown ledger:ledger /var/lib/personal-ledger
sudo chown root:ledger .env && sudo chmod 640 .env
# 用 systemd 单元（把占位符替换成实际路径）
sed -e "s#__NODE__#$(command -v node)#g" \
    -e "s#__APP_DIR__#/opt/personal-ledger#g" \
    -e "s#__DATA_DIR__#/var/lib/personal-ledger#g" \
    deploy/linux/personal-ledger.service | sudo tee /etc/systemd/system/personal-ledger.service
sudo systemctl daemon-reload && sudo systemctl enable --now personal-ledger
```

---

## 附：目录与端口速查

| 项目 | 路径 / 端口 |
|---|---|
| 程序目录 | `/opt/personal-ledger` |
| 环境配置 | `/opt/personal-ledger/.env` |
| 数据 / 备份目录 | `/var/lib/personal-ledger`、`/var/lib/personal-ledger/backups` |
| systemd 服务 | `personal-ledger.service` |
| 应用监听 | `127.0.0.1:3000`（可在 `.env` 修改） |
| MySQL | `127.0.0.1:3306`，库 `personal_ledger`，账号 `ledger` |
| SQL 文件 | `/opt/personal-ledger/sql/init-user.sql`、`schema.sql` |
