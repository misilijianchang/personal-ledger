# 个人资金台账管家 · Tomcat + Oracle 部署说明

本包是 **纯 Java Web（WAR）+ Oracle** 版本，不需要 Node.js、不需要 Nginx、不需要 MySQL：

- 后端由 Node/Express 重写为 Java 8 Servlet + JDBC，打成标准 WAR，由 **Tomcat 9** 直接提供页面与 `/api` 接口
- 数据库由 MySQL 换为 **Oracle 11g 及以上**（11g / 12c / 19c / 21c 均可；JDBC 驱动 `ojdbc8` 已打进 WAR，开箱即用）
- 前端页面与交互保持原样（仅把界面里「MySQL / Node 服务」等文案改为「Oracle / Tomcat 服务」），接口路径与 JSON 结构保持兼容
- 密码仍使用 scrypt 加盐哈希，已实现与旧版 Node 完全一致的 scrypt 算法，可直接校验旧版数据库里的密码哈希

## 一、包内容

```
personal-ledger-tomcat-oracle-1.5.1/
├── xfbiderjc.war                        # 可直接部署的 WAR（含前端、Java 后端、ojdbc8）；上下文路径 /xfbiderjc/
├── lib/ojdbc8.jar                       # Oracle JDBC 驱动副本（配置 JNDI 连接池时用到）
├── lib/ojdbc6-11.2.0.4.jar              # 备用驱动：仅当老版本 11g 与 ojdbc8 不兼容时替换使用
├── sql/
│   ├── oracle-create-user.sql           # 以 SYSDBA 执行：创建 ledger 用户并授权
│   ├── oracle-schema.sql                # 以 ledger 执行：建 7 张表与索引、写入结构版本
│   └── oracle-drop.sql                  # 清空重建时使用（危险，会删数据）
├── deploy/tomcat/
│   ├── install.sh                       # 安装脚本：部署 xfbiderjc.war、生成配置（不涉及数据库/SQL）
│   ├── personal-ledger.properties.example  # 数据库连接等配置模板
│   ├── xfbiderjc.xml.example            # 可选：Tomcat JNDI 连接池配置示例（放到 conf/Catalina/localhost/xfbiderjc.xml）
│   └── backup-oracle.sh                 # 可选：expdp 逻辑备份示例
├── README-TOMCAT-ORACLE.md              # 本文件
└── CHANGELOG.md
```

> **部署上下文为 `/xfbiderjc/`**：`install.sh` 把 WAR 部署为 `webapps/xfbiderjc.war`，访问地址 `http://服务器IP:8888/xfbiderjc/`；前端资源与接口在 WAR 内已改为相对路径（`assets/...`、`api/...`），Cookie 路径也按上下文生成，因此改成 `ROOT.war` 或其他名字部署同样可用。原有的 `webapps/ROOT` 不会被改动。
>
> SQL 脚本（建用户/建表）已执行过的话，`install.sh` 不会重复执行或复制 SQL，只负责部署 WAR 与配置。

## 二、环境要求

| 组件 | 要求 | 说明 |
|---|---|---|
| JDK | **JDK 8 或更高** | 推荐 OpenJDK 8 / 11 / 17；WAR 用 Java 8 编译 |
| Tomcat | **Tomcat 9.x** | 使用 `javax.servlet`（Servlet 4.0）。**不要用 Tomcat 10/11**，它们改成 `jakarta.servlet`，本 WAR 不兼容 |
| Oracle | **Oracle Database 11g (11.2) 及以上** | 兼容 11g / 12c / 18c / 19c / 21c / 23ai；主键用序列（Java 端插入时取 `NEXTVAL`）、查询用 `ROWNUM`，不含 12c 专属语法（无 `IDENTITY`、无 `FETCH FIRST`）；不支持 MySQL/MariaDB |
| 驱动 | `ojdbc8` 19.x | 已包含在 WAR 的 `WEB-INF/lib/ojdbc8.jar`，无需单独安装；若数据库是 11.2.0.4 之前的早期 11g 且驱动报认证/兼容错误，改用包内 `lib/ojdbc6-11.2.0.4.jar`（见排查表） |

本机没有 Tomcat 时：

```bash
# 示例：下载 Tomcat 9 到 /opt/tomcat
cd /tmp
curl -fLO https://archive.apache.org/dist/tomcat/tomcat-9/v9.0.98/bin/apache-tomcat-9.0.98.tar.gz
sudo mkdir -p /opt/tomcat
sudo tar -xzf apache-tomcat-9.0.98.tar.gz -C /opt/tomcat --strip-components=1
```

## 三、初始化 Oracle（SQL）

先准备好 Oracle 实例，并知道连接信息：

- 主机/端口：如 `127.0.0.1:1521`
- 服务名（Service Name）：用 `lsnrctl status` 查看。11g 常见为 `orcl`（或 11g XE 的 `XE`）；12c+ 多租户常见为 `ORCLPDB1`。SID 形式也可写 `jdbc:oracle:thin:@主机:1521:SID`
- SYSDBA 账号：`sqlplus / as sysdba` 或 `sqlplus sys/密码@//主机:1521/ORCLCDB as sysdba`

### 1. 创建应用用户（以 SYSDBA 执行）

编辑 `sql/oracle-create-user.sql`，把 3 处（实际为 1 处密码 + 注释）`ChangeThis_Ledger_Pwd_2026` 改成你的强密码。Oracle 密码建议只使用字母、数字、`_`，避免 `@ / :` 等连接串特殊字符；如需特殊字符需在 JDBC URL 中做转义。

```bash
# 方式 A：本机 sqlplus（Linux）
sqlplus / as sysdba
SQL> @/opt/personal-ledger/sql/oracle-create-user.sql
```

> **多租户注意（仅 12c+ 有 PDB，11g 忽略本段）**：如果登录后是在 CDB 根容器（`SHOW CON_NAME` 显示 `CDB$ROOT`），要先切到业务 PDB：
> ```sql
> SHOW PDBS;
> ALTER SESSION SET CONTAINER = ORCLPDB1;
> @/opt/personal-ledger/sql/oracle-create-user.sql
> ```

也可以把 `oracle-create-user.sql` 里的 `CREATE USER`、`GRANT` 两条语句复制到 SQL Developer / DBeaver / Navicat 以 SYSDBA 执行。

### 2. 建表（以 ledger 用户执行）

```bash
sqlplus ledger/你的密码@//127.0.0.1:1521/ORCLPDB1   # 11g 换成你的服务名，如 orcl / XE
SQL> @/opt/personal-ledger/sql/oracle-schema.sql
```

脚本会在 `LEDGER` schema 下创建 7 张表（`APP_META`、`APP_USER`、`USER_SESSION`、`LEDGER_STATE`、`DOC_ITEM`、`CALENDAR_EVENT`、`CHANGE_LOG`）、索引，以及 2 个序列（`APP_USER_SEQ`、`CHANGE_LOG_SEQ`：`APP_USER.ID` / `CHANGE_LOG.ID` 的主键值由 Java 端插入时直接取 `NEXTVAL`，**不用触发器**，因为 11g 不支持 `IDENTITY` 列），并写入 `APP_META.K='schema_version' → '3'`。

> 脚本全文是普通 SQL（只有分号、没有 PL/SQL 块和 `/` 分隔符），PL/SQL Developer、DBeaver、Navicat、SQL Developer、sqlplus 都可以整段执行。
> 建好后再执行 `oracle-drop.sql` 会把 7 张表、2 个序列连同数据一起清掉（纯 DROP 语句，某行提示 `ORA-00942` / `ORA-02289` 表示该对象本来就不存在，忽略继续即可）。

验证：

```sql
SELECT TABLE_NAME FROM USER_TABLES ORDER BY TABLE_NAME;
SELECT * FROM APP_META;
```

> 重复执行 `oracle-schema.sql` 会报表或序列已存在（`ORA-00955`、`ORA-01408` 等）；如需清空重建，先执行 `oracle-drop.sql`（会删除全部数据，慎用），再重跑 `oracle-schema.sql`。
> 表名、列名在 Oracle 中都是大写（未加引号），Java 端已按此适配。

### 3. 验证 JDBC 连通性（可选）

```bash
# 用包内自带的 ojdbc8 快速测试（可选，需要 jshell/java）
# 正式部署后也可以直接看 /api/health 返回
```

## 四、部署到 Tomcat

把 `personal-ledger-tomcat-oracle-1.5.1.tar.gz` 上传到服务器并解压：

```bash
cd /tmp
tar -xzf personal-ledger-tomcat-oracle-1.5.1.tar.gz
cd personal-ledger-tomcat-oracle-1.5.1
```

安装脚本**不需要 root**，推荐直接用 Tomcat 的运行用户（如 `tomcat`）执行：

```bash
# 方式 A（推荐）：Tomcat 以 tomcat 用户运行，/opt/tomcat 归 tomcat 所有
bash deploy/tomcat/install.sh

# 如果当前登录的是 root 或其他用户，切到 Tomcat 运行用户再执行：
sudo -u tomcat -H bash deploy/tomcat/install.sh

# 方式 B：以 root 执行（脚本会把生成的配置 chown 给 Tomcat 目录属主）
sudo CATALINA_HOME=/opt/tomcat bash deploy/tomcat/install.sh
```

脚本行为与注意点：

- 自动探测 `/opt/tomcat`、`$HOME/tomcat`、`/opt/tomcat`、`/usr/local/tomcat`、`/var/lib/tomcat9`、`/var/lib/tomcat10`、`$HOME/tomcat`、`/opt/apache-tomcat-*`；若部署包解压在 Tomcat 目录内（如 `.../tomcat/personal-ledger-tomcat-oracle-1.5.1`），也会自动向上查找 Tomcat。判断依据是存在 `webapps`，或同时有 `bin/catalina.sh` 与 `conf`；缺少 `webapps` 且可写时自动创建。找不到时请设置 `CATALINA_HOME=/你的/tomcat`（系统包安装可写 `CATALINA_BASE=/var/lib/tomcat9 CATALINA_HOME=/usr/share/tomcat9`）。
- 当前用户必须对 `$CATALINA_BASE/webapps` 有写权限，脚本开头会检查并给出提示；不满足就换 Tomcat 运行用户执行（见方式 A）或由管理员处理。
- SQL/说明文档默认复制到 `$CATALINA_BASE/personal-ledger`（非 root 时，例如 `/opt/tomcat/personal-ledger`；root 时为 `/opt/personal-ledger`），可用 `LEDGER_HOME=/可写目录` 覆盖；目录不可写时跳过复制，不影响部署。
- 配置文件默认生成在 `$CATALINA_BASE/conf/personal-ledger.properties`：若部署包同目录提供了已填好数据库连接的 `deploy/tomcat/personal-ledger.properties`（本机部署包内含，不进 Git 仓库），脚本会优先复制它；没有则用 `.example` 模板。若该文件已存在则保留不动，但检测到模板占位值（`127.0.0.1` / `ledger`）时会提示修改。如果 `conf` 目录不可写（如发行版包安装时属 root）：脚本会改写到 `$CATALINA_BASE/personal-ledger.properties`，并自动在 `$CATALINA_BASE/bin/setenv.sh` 追加 `-Dledger.config=该文件`；若 `bin` 也不可写，按脚本提示由管理员在启动参数中加上 `-Dledger.config=...`。
- `lib/ojdbc8.jar` 仅在 `$CATALINA_HOME/lib` 可写且尚无该文件时复制；不可写会跳过（WAR 内已自带驱动，直连模式不受影响；日后用 JNDI 连接池时由管理员手动复制）。
- 旧的 `webapps/xfbiderjc`、`xfbiderjc.war` 会备份到 `$CATALINA_BASE/webapps-backup/<时间戳>/`（该目录不可写时改存到 `~/personal-ledger-webapps-backup/`）；原 `webapps/ROOT` 不动。
- 不再复制 `sql/`、也不打印数据库初始化步骤（SQL 需事先在数据库执行；安装脚本只部署 WAR 和配置）。
- 默认不重启 Tomcat；追加 `--restart` 参数会调用 `shutdown.sh` / `startup.sh` 重启。
- **端口**：脚本会把 `${catalina.base}/conf/server.xml` 中第一个 `<Connector>`（HTTP）的端口改为 **8888**（改前备份为 `server.xml.bak.<时间戳>`）；可用 `TOMCAT_PORT=8080` 指定其他端口，`TOMCAT_PORT=keep` 跳过不修改。需重启 Tomcat 生效，防火墙放行 8888。

脚本完成后编辑配置（路径以脚本实际输出为准）：

```bash
vi /opt/tomcat/conf/personal-ledger.properties
```

```properties
db.url=jdbc:oracle:thin:@//127.0.0.1:1521/ORCLPDB1
db.user=ledger
db.password=与 oracle-create-user.sql 一致的密码
session.cookie=wb_lid
session.rememberDays=7
session.idleHours=12
session.secure=false
app.env=production
github.owner=misilijianchang
github.repo=personal-ledger
github.token=
```

重启 Tomcat（用 Tomcat 运行用户执行，无需 sudo）：

```bash
# 标准脚本方式（JAVA_HOME 需已配置，比如 /usr/lib/jvm/java-8-openjdk）
/opt/tomcat/bin/shutdown.sh || true
sleep 2
/opt/tomcat/bin/startup.sh

# 若 Tomcat 由 systemd 管理：
# sudo systemctl restart tomcat9     # 或 tomcat
```

如果配置文件之前由 root 创建、Tomcat 用户读不到（提示 Permission denied），用 root 修正属主一次：

```bash
sudo chown $(stat -c '%U:%G' /opt/tomcat/webapps) /opt/tomcat/conf/personal-ledger.properties
sudo chmod 640 /opt/tomcat/conf/personal-ledger.properties
```

验证：

```bash
curl -s http://127.0.0.1:8888/xfbiderjc/api/health
```

正常应返回 `"ok":true`、`"version":"1.5.1"`、`"db":{"ok":true, "schemaVersion":"3", ...}`。

浏览器访问 `http://服务器IP:8888/xfbiderjc/`，首次会提示创建管理员（用户名 2-32 位，密码 4-8 位数字）。

### 手动部署（不用 install.sh）

```bash
# 1. 部署 WAR 为 xfbiderjc.war（上下文 /xfbiderjc/；同名的旧应用先备份/移走）
sudo cp xfbiderjc.war /opt/tomcat/webapps/xfbiderjc.war
# 2. 配置
sudo cp deploy/tomcat/personal-ledger.properties.example /opt/tomcat/conf/personal-ledger.properties
sudo nano /opt/tomcat/conf/personal-ledger.properties
#    若 Tomcat 不是以 root 运行，把配置交给 Tomcat 属主：
#    sudo chown $(stat -c '%U:%G' /opt/tomcat/webapps) /opt/tomcat/conf/personal-ledger.properties
# 3. 重启 Tomcat（用 Tomcat 运行用户）
/opt/tomcat/bin/shutdown.sh; sleep 2; /opt/tomcat/bin/startup.sh
```

## 五、可选：使用 Tomcat JNDI 连接池（推荐生产）

默认模式每次数据库操作新建 JDBC 连接（个人使用足够）。生产多人使用时建议配置 Tomcat JNDI 连接池：

```bash
# 1. ojdbc8 放到 Tomcat lib（install.sh 已自动复制；手动部署时复制 lib/ojdbc8.jar）
sudo cp lib/ojdbc8.jar /opt/tomcat/lib/

# 2. 写 context 文件（参考 deploy/tomcat/xfbiderjc.xml.example；文件名要与 xfbiderjc.war 一致）
sudo mkdir -p /opt/tomcat/conf/Catalina/localhost
sudo cp deploy/tomcat/xfbiderjc.xml.example /opt/tomcat/conf/Catalina/localhost/xfbiderjc.xml
sudo nano /opt/tomcat/conf/Catalina/localhost/xfbiderjc.xml   # 修改 url / username / password

# 3. 重启 Tomcat
```

应用启动时会优先查找 `java:comp/env/jdbc/personalLedger`，找到即使用连接池；未配置则回退读取 `conf/personal-ledger.properties` 直连。使用 JNDI 后 `personal-ledger.properties` 里的 `db.*` 可以留空或忽略。

如果 `xfbiderjc.xml` 配置了但启动日志提示找不到数据源，检查：文件名是否与 WAR 名一致（`conf/Catalina/localhost/xfbiderjc.xml`）、驱动是否在 `$CATALINA_HOME/lib/ojdbc8.jar`、`factory` 属性是否与 Tomcat 版本匹配（Tomcat 9 自带 `tomcat-jdbc` 与 `tomcat-dbcp`）、以及 Tomcat 日志 `logs/catalina.out`。

## 六、端口与防火墙（无需 Nginx）

Tomcat HTTP 连接器端口由 `install.sh` 自动调整为 **8888**：它把 `${catalina.base}/conf/server.xml` 中第一个 `<Connector>` 的 `port` 改为 8888，修改前自动备份为 `server.xml.bak.<时间戳>`，重启 Tomcat 后生效。可用环境变量覆盖：`TOMCAT_PORT=8080`（改成别的端口）或 `TOMCAT_PORT=keep`（不改 server.xml，保持原端口）。

手动修改方法（脚本已自动处理时无需执行）：

```bash
# 标准 server.xml 的 HTTP Connector 形如 <Connector port="8080" protocol="HTTP/1.1"
# 把端口改成 8888（原端口不是 8080 时把左边也换成实际值）
sed -i 's/<Connector port="8080"/<Connector port="8888"/' /opt/tomcat/conf/server.xml
grep -n '<Connector' /opt/tomcat/conf/server.xml
# 确认只改了 HTTP Connector（protocol="HTTP/1.1"），AJP 的 8009 等其他 Connector 不动
```

如需改用 **80** 端口：同法把 `8888` 改成 `80` 后重启。80 端口在 Linux 上绑定需要特权：可以让 Tomcat 以 root 启动（不推荐），或用 authbind / setcap：

```bash
#   sudo setcap 'cap_net_bind_service=+ep' $(readlink -f $(which java))
#   （注意：setcap 给 java 绑定低端口会影响整台机器所有 java，按需使用）
# 更稳妥的做法：继续用 8888，防火墙只开放业务端口；或用端口转发 80→8888：
#   sudo iptables -t nat -A PREROUTING -p tcp --dport 80 -j REDIRECT --to-ports 8888
```

防火墙（放行 8888）：

```bash
# Ubuntu ufw
sudo ufw allow 8888/tcp

# RHEL / Rocky / Alma firewalld
sudo firewall-cmd --permanent --add-port=8888/tcp && sudo firewall-cmd --reload
```

**Oracle 1521 不要对公网开放**，只允许 Tomcat 所在主机访问即可。

## 七、时区设置

台账中的日期（资料日期、日程、创建时间）按 JVM 默认时区显示。建议统一为 Asia/Shanghai：

```bash
# Tomcat setenv.sh
echo 'export JAVA_OPTS="$JAVA_OPTS -Duser.timezone=Asia/Shanghai"' | sudo tee -a /opt/tomcat/bin/setenv.sh
sudo chmod +x /opt/tomcat/bin/setenv.sh
sudo systemctl restart tomcat  # 或 shutdown.sh && startup.sh
```

Oracle 会话时间使用数据库服务器时间（`SYSDATE`），也请确认数据库主机时区为业务时区。

## 八、备份与恢复

### Oracle 逻辑备份（推荐）

Oracle 备份由 DBA 侧负责，常用 Data Pump `expdp` / RMAN；也可使用包内示例 `deploy/tomcat/backup-oracle.sh`（需先创建目录对象并授权）：

```sql
-- 以 DBA 执行一次
CREATE OR REPLACE DIRECTORY LEDGER_DUMP AS '/var/backups/personal-ledger';
GRANT READ, WRITE ON DIRECTORY LEDGER_DUMP TO ledger;
```

```bash
DB_PASSWORD='ledger密码' ORACLE_HOME=/opt/oracle/product/19c/dbhome_1 ORACLE_SID=ORCLCDB \
  bash /opt/personal-ledger/deploy/backup-oracle.sh
```

恢复：

```bash
impdp "ledger/密码@//127.0.0.1:1521/ORCLPDB1" schemas=ledger directory=LEDGER_DUMP dumpfile=ledger_YYYYMMDD-HHMMSS.dmp
```

也可以随时在应用「设置 → 备份与恢复」中导出 JSON 备份（存放在浏览器下载目录），或直接访问 `GET /api/state/export`（需登录）。

> 原 Node 版的「每天自动 mysqldump 到 backups/」在 Tomcat + Oracle 版中不再存在，请用 Oracle 的备份机制（expdp / RMAN）或把 `backup-oracle.sh` 加入 cron。

### 从旧版（Node + MySQL）迁移数据

旧版的账号、台账、资料、日程都存在 MySQL 中，新版本使用 Oracle，无法直接复用数据库文件，推荐：

1. 在旧版界面登录 → 「设置 → 备份与恢复」导出 JSON 备份文件（或管理员逐用户导出 `GET /api/state/export`）；
2. 在新版（Tomcat + Oracle）首次访问创建管理员，按需创建其他用户与权限；
3. 登录对应用户 →「备份与恢复」导入该 JSON 备份。

说明：密码哈希算法（scrypt）两端完全兼容，但由于数据库不同，账号需重新创建；旧版导出的 JSON 不含密码。用户权限需在新版「用户管理」中重新设置一次。

## 九、常见问题排查

| 现象 | 排查 |
|---|---|
| 访问 `/` 404 或样式/接口丢失 | 应用部署在 `/xfbiderjc/` 上下文（`webapps/xfbiderjc.war`），请访问 `http://服务器IP:8888/xfbiderjc/`；只有把 WAR 改名为 `ROOT.war` 才走根路径。若 `/xfbiderjc/` 能开但样式 404，说明用的是旧 WAR，请换本包 `xfbiderjc.war`（资源已改相对路径） |
| 启动报 `ClassNotFoundException: javax.servlet.http.HttpServlet` 或 `NoClassDefFoundError: javax/servlet/...` | 用了 Tomcat 10/11；请换 **Tomcat 9.x** |
| `/xfbiderjc/api/health` 503，`无法连接 Oracle` | 检查 Oracle 监听（`lsnrctl status`）、`db.url` 主机/端口/服务名；用 `tnsping` 或 `sqlplus ledger/密码@//127.0.0.1:1521/ORCLPDB1` 验证 |
| `/xfbiderjc/api/health` 503，`数据表不存在` | 没有以 `ledger` 用户执行 `sql/oracle-schema.sql`，或表建在了别的 schema；确认 `SELECT TABLE_NAME FROM USER_TABLES` 在 `LEDGER` 下有 7 张表 |
| 报 `ORA-01950: 对表空间 'LEDGER_DATA' 无权限`（旧版脚本报 `'USERS'`） | 应用用户 `ledger` 没有 `LEDGER_DATA` 表空间配额（建用户时未授权限，或当前登录的不是 SYSDBA 无法分配配额）。以 **SYSDBA** 执行 `ALTER USER ledger DEFAULT TABLESPACE LEDGER_DATA QUOTA UNLIMITED ON LEDGER_DATA;`，确认 `SELECT tablespace_name, max_bytes FROM user_ts_quotas;`（以 ledger 登录）有 `LEDGER_DATA` 行后，再以 ledger 重跑 `oracle-schema.sql`；在 `oracle-create-user.sql` 的 `CREATE USER` 就报此错时，改用 `sqlplus / as sysdba` 或 `sys/密码@... as sysdba` 执行。若报 `ORA-00959 表空间不存在`，说明库中没有 `LEDGER_DATA`，请 DBA 先建该表空间或把脚本里的表空间名改成实际名称 |
| `ORA-01017 用户名或密码不正确` | `personal-ledger.properties` 的 `db.user` / `db.password` 与 `oracle-create-user.sql` 不一致；注意密码大小写与引号 |
| `ORA-12514 服务名不正确` | `db.url` 里的 `ORCLPDB1` 换成实际 PDB 服务名（`lsnrctl status` 查看） |
| 页面能开但登录后马上掉线 | 用 HTTP 访问却设置了 `session.secure=true`；改回 `false` 重启 |
| 配置文件不生效 | 文件应在 `${catalina.base}/conf/personal-ledger.properties`；用 `-Dledger.config=/path` 可覆盖；若启用了 JNDI 则 JNDI 优先 |
| `--restart` 提示「未找到 shutdown.sh / startup.sh」 | 脚本改为用 `sh` 调用（脚本无可执行权限也能用），并依次在 `$CATALINA_BASE/bin`、`$CATALINA_HOME/bin`、`TOMCAT_BIN` 找 `shutdown.sh`/`startup.sh`，找不到时回退 `catalina.sh stop/start`。若仍提示，查看 `ls -la /你的tomcat/bin` 与 `ps -ef \| grep [c]atalina`（从进程参数看真实 `catalina.base`），手动执行 `/你的tomcat/bin/shutdown.sh; sleep 2; /你的tomcat/bin/startup.sh`（无执行权限前面加 `sh`），或 `systemctl restart tomcat`。也可 `TOMCAT_BIN=/实际的/tomcat/bin bash deploy/tomcat/install.sh --restart` 只做重启 |
| 500 报中文乱码 | 确认 WAR 是最新构建（`version.properties`），以及 Tomcat 启动参数 `-Dfile.encoding=UTF-8` |
| 更新检查失败 | Tomcat 服务器需能访问 `api.github.com`；离线不影响台账功能 |
| 日期差 8 小时 | 按第七节设置 JVM 时区并重启 Tomcat |
| 建表报 `ORA-02000: 缺失 ALWAYS 关键字` | 这说明当前 Oracle 是 11g，而旧版建表脚本使用了 12c+ 的 `IDENTITY` 列。请使用本包最新的 `sql/oracle-schema.sql`（已改为序列实现，无触发器、无 PL/SQL 块），重新部署 WAR 即可；若已残留部分表，先执行 `sql/oracle-drop.sql` 再重跑 |
| 建表/删表报 `ORA-00900: 无效 SQL 语句` | 旧版脚本含 PL/SQL 触发器块和 `/` 分隔符，在 DBeaver 等客户端整段执行时 `/` 或块内分号会被当成独立语句发给 Oracle。请改用本包最新脚本（纯普通 SQL 语句，无 `/`、无触发器）；执行时整段运行即可 |
| 建表报 `ORA-00955 名称已由现有对象使用` | 上次建表中途失败留下同名对象（如 `APP_META`）或重复执行；先执行 `sql/oracle-drop.sql` 再重新执行 `sql/oracle-schema.sql` |
| 启动/健康检查报 `ORA-28040`、`No matching authentication protocol` 或驱动不兼容 | 老版本 11g（低于 11.2.0.4，如 11g XE 11.2.0.2）与 `ojdbc8` 可能不兼容。按下方步骤用包内备用驱动 `lib/ojdbc6-11.2.0.4.jar` 替换 WAR 中的驱动后重新部署 |
| 忘记管理员密码 | 用 SQL 直接重置：先算出新哈希（或临时新建账户），生产可用 `sqlplus` 操作 `APP_USER`；更简单的方式是保留旧密码或重新创建用户后由其他管理员重置。若只有一个管理员且忘记密码，可清空 `APP_USER`（会级联删除全部台账数据，慎用）后重新初始化 |

### 备用 JDBC 驱动（仅老版本 11g 需要）

如果数据库是早期 11g（低于 11.2.0.4）且 `ojdbc8` 连接报 `ORA-28040` 等错误，用包内 `lib/ojdbc6-11.2.0.4.jar` 替换 WAR 里的驱动：

```bash
cd /tmp && rm -rf warfix && mkdir warfix && cd warfix
PKG=/解压后的personal-ledger-tomcat-oracle-1.5.1   # 改成你的实际解压目录
jar xf "$PKG/xfbiderjc.war"
cp "$PKG/lib/ojdbc6-11.2.0.4.jar" WEB-INF/lib/ojdbc8.jar   # 文件名保持 ojdbc8.jar，内容换成 ojdbc6 驱动
jar cf /tmp/xfbiderjc.war .
cp /tmp/xfbiderjc.war /opt/tomcat/webapps/xfbiderjc.war     # 用 Tomcat 运行用户执行（需可写 webapps）
/opt/tomcat/bin/shutdown.sh; sleep 2; /opt/tomcat/bin/startup.sh
```

`WEB-INF/lib/ojdbc8.jar` 只是驱动 jar 的存放位置，文件名不影响驱动加载；确认 Tomcat 的 `lib/` 里也有同一驱动（`install.sh` 复制的那份），避免两份不同版本驱动同时加载。

## 十、安全建议

- 登录密码限定 4-8 位数字，抗暴力破解能力弱。**不要直接暴露在公网**：建议只开内网 / 安全组白名单，或配置 Tomcat HTTPS（`server.xml` 的 SSL Connector，证书可用 certbot 或企业证书）并把 `session.secure=true`。
- 应用自带同 IP 连续 5 次失败锁定 60 秒的保护，但不足以防御分布式爆破。
- 配置文件含数据库密码，保持 `640` 权限，仅 Tomcat 运行用户可读。
- 定期用 Oracle 官方方式备份，并验证可恢复。
