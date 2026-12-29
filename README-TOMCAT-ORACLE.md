# 个人资金台账管家 · Tomcat + Oracle 部署说明

> 文档中的 `192.0.2.x`（RFC 5737 示例地址）、`ledger.example.com`、`ledger`、`ORCLPDB1`、`LEDGER_DATA` 等均为**占位示例**，请替换为你的实际环境；真实的数据库地址、账号密码、服务器 IP/域名只保存在本地不入库的配置文件中，不要提交到公开仓库。

本包是 **纯 Java Web（Tomcat 展开目录）+ Oracle** 版本，不需要 Node.js、不需要 Nginx、不需要 MySQL：

- 后端由 Node/Express 重写为 Java 8 Servlet + JDBC，以**已解压的目录**形式提供，由 **Tomcat 9** 直接提供页面与 `/api` 接口（不再需要 WAR 包）
- 数据库由 MySQL 换为 **Oracle 11g 及以上**（11g / 12c / 19c / 21c 均可；JDBC 驱动 `ojdbc8` 已内置在 `WEB-INF/lib/`，开箱即用）
- 前端页面与交互保持原样（仅把界面里「MySQL / Node 服务」等文案改为「Oracle / Tomcat 服务」），接口路径与 JSON 结构保持兼容
- 密码仍使用 scrypt 加盐哈希，已实现与旧版 Node 完全一致的 scrypt 算法，可直接校验旧版数据库里的密码哈希

## 一、包内容

```
personal-ledger-tomcat-oracle-1.5.1/
├── xfbiderjc/                           # 已解压好的应用目录（前端、Java 后端、ojdbc8）；整个文件夹上传到 webapps/ 即可；上下文路径 /xfbiderjc/
├── lib/ojdbc8.jar                       # Oracle JDBC 驱动副本（配置 JNDI 连接池时用到）
├── lib/ojdbc6-11.2.0.4.jar              # 备用驱动：仅当老版本 11g 与 ojdbc8 不兼容时替换使用
├── sql/
│   ├── oracle-create-user.sql           # 以 SYSDBA 执行：创建 ledger 用户并授权
│   ├── oracle-schema.sql                # 以 ledger 执行：建 7 张表与索引、写入结构版本
│   ├── oracle-data.sql                  # 以 ledger 执行：导入当前数据（账号/台账/日志，不含登录会话）
│   └── oracle-drop.sql                  # 清空重建时使用（危险，会删数据）
├── deploy/tomcat/
│   ├── install.sh                       # 安装脚本：部署展开目录 xfbiderjc/、生成配置（不涉及数据库/SQL）
│   ├── install-tomcat9.sh               # 补装 Tomcat 9 程序（缺 bin/lib 或新机器；优先用包内离线包）
│   ├── apache-tomcat-9.0.98.tar.gz      # Tomcat 9.0.98 官方发行包（离线补装用；Apache-2.0 许可）
│   ├── personal-ledger.properties.example  # 数据库连接等配置模板
│   ├── xfbiderjc.xml.example            # 可选：Tomcat JNDI 连接池配置示例（放到 conf/Catalina/localhost/xfbiderjc.xml）
│   └── backup-oracle.sh                 # 可选：expdp 逻辑备份示例
├── README-TOMCAT-ORACLE.md              # 本文件
└── CHANGELOG.md
```

> **部署上下文为 `/xfbiderjc/`**：把 `xfbiderjc/` 文件夹放到 `webapps/xfbiderjc/` 即可，访问地址 `http://服务器IP:8888/xfbiderjc/`（示例对外发布地址：`https://ledger.example.com:9443/xfbiderjc/`）；前端资源与接口已改为相对路径（`assets/...`、`api/...`），Cookie 路径也按上下文生成，因此文件夹改名为 `ROOT` 部署同样可用。原有的 `webapps/ROOT` 不会被改动。**不要同时保留旧的 `webapps/xfbiderjc.war`**，否则 Tomcat 可能从 WAR 重新解压覆盖目录。
>
> SQL 脚本（建用户/建表）已执行过的话，`install.sh` 不会重复执行或复制 SQL，只负责部署应用目录与配置。

## 二、环境要求

| 组件 | 要求 | 说明 |
|---|---|---|
| JDK | **JDK 8 或更高** | 推荐 OpenJDK 8 / 11 / 17；字节码用 Java 8 编译 |
| Tomcat | **Tomcat 9.x** | 使用 `javax.servlet`（Servlet 4.0）。**不要用 Tomcat 10/11**，它们改成 `jakarta.servlet`，本应用不兼容 |
| Oracle | **Oracle Database 11g (11.2) 及以上** | 兼容 11g / 12c / 18c / 19c / 21c / 23ai；主键用序列（Java 端插入时取 `NEXTVAL`）、查询用 `ROWNUM`，不含 12c 专属语法（无 `IDENTITY`、无 `FETCH FIRST`）；不支持 MySQL/MariaDB |
| 驱动 | `ojdbc8` 19.x | 已包含在 `xfbiderjc/WEB-INF/lib/ojdbc8.jar`，无需单独安装；若数据库是 11.2.0.4 之前的早期 11g 且驱动报认证/兼容错误，改用包内 `lib/ojdbc6-11.2.0.4.jar`（见排查表） |

### 补装 Tomcat 9（机器没有 Tomcat 程序，或现有目录缺 bin/lib 时）

包内自带 `deploy/tomcat/install-tomcat9.sh` 和 `deploy/tomcat/apache-tomcat-9.0.98.tar.gz`，**用 Tomcat 运行用户（如 tomcat）执行，无需 root、无需外网**：

```bash
# 把 Tomcat 9 程序补进现有实例目录（默认 /opt/tomcat）
bash deploy/tomcat/install-tomcat9.sh
# 或指定目录
bash deploy/tomcat/install-tomcat9.sh --dir /opt/tomcat
```

- 目标已有 `conf/server.xml`、`webapps/` 时：**只补缺失的 `bin/`、`lib/`、`conf/` 模板等文件**，不覆盖已有内容，不放入 manager/examples 等示例/管理应用。
- 目标为空目录时：安装完整 Tomcat 9（`webapps` 只保留默认 `ROOT`）。
- 已经检测到 `bin/catalina.sh` 时不会重装；需要补齐缺失文件可加 `TOMCAT_FORCE=1`。
- 使用自己的离线包：`TOMCAT_TARBALL=/路径/apache-tomcat-9.0.98.tar.gz bash deploy/tomcat/install-tomcat9.sh --dir /你的/tomcat`；指定其他下载源：`TOMCAT_DOWNLOAD_URL=...`。
- 安装后确认 JDK：`java -version`（需 JDK 8+）。若 `JAVA_HOME` 未设置且启动报找不到 Java：
  ```bash
  echo 'export JAVA_HOME=/你的/JDK目录' >> /opt/tomcat/bin/setenv.sh
  ```
- **必须是 Tomcat 9.x**：不要用 Tomcat 10/11（`jakarta.servlet`，与本应用的 `javax.servlet` 不兼容）。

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

### 3. 导入当前数据（oracle-data.sql）

`sql/oracle-data.sql` 由 `scripts/export-oracle-data.js` 从当前本地 MySQL 数据导出（导出时间见脚本头部注释），导入后直接沿用现有账号与台账数据，无需重新创建管理员：

- `APP_META` 1 条；`APP_USER` 3 条（保留原用户名、密码哈希 scrypt、角色与菜单/按钮权限，**密码不变**）
- `LEDGER_STATE` 2 条（用户 1、12 的台账 JSON，CLOB 按 500 字节分块，内容与当前数据逐字节一致）
- `CHANGE_LOG` 211 条；`DOC_ITEM`、`CALENDAR_EVENT` 当前为 0 条
- 不迁移 `USER_SESSION`（31 条登录会话），部署后重新登录即可
- 当前导出数据不含 `&`，sqlplus 可直接执行；若以后重新导出的数据含 `&`，在 sqlplus 里先执行 `SET DEFINE OFF`

在 `oracle-schema.sql` 已执行成功后，**以应用用户（如 `ledger`）** 执行：

```bash
sqlplus ledger/你的密码@//192.0.2.20:1521/ORCLPDB1
SQL> @sql/oracle-data.sql
```

（DBeaver / Navicat / PL/SQL Developer 可直接打开 `sql/oracle-data.sql` 整段执行；脚本为纯普通 SQL，无 PL/SQL 块和 `/` 分隔符。）

脚本开头会清空 `CHANGE_LOG、CALENDAR_EVENT、DOC_ITEM、LEDGER_STATE、USER_SESSION、APP_USER、APP_META` 再写入，**可重复执行**；末尾把 `APP_USER_SEQ` 重置为 `13`、`CHANGE_LOG_SEQ` 重置为 `220`（均为 `MAX(ID)+1`），之后新增用户/日志不会主键冲突。

验证数据：

```sql
SELECT COUNT(*) FROM APP_USER;        -- 3
SELECT COUNT(*) FROM LEDGER_STATE;    -- 2
SELECT USER_ID, REV, DBMS_LOB.GETLENGTH(PAYLOAD) FROM LEDGER_STATE ORDER BY USER_ID;
SELECT USERNAME, ROLE, STATUS FROM APP_USER ORDER BY ID;
```

> 当前数据如有更新，可在项目目录重新生成：`npm run db:export-oracle`（等价 `node scripts/export-oracle-data.js`），再把新的 `sql/oracle-data.sql` 导入 Oracle。`oracle-data.sql` 含密码哈希与个人台账数据，`.gitignore` 已忽略，不进 Git 仓库，只随部署包分发，请妥善保管部署包。

### 4. 验证 JDBC 连通性（可选）

```bash
# 用包内自带的 ojdbc8 快速测试（可选，需要 jshell/java）
# 正式部署后也可以直接看 /api/health 返回
```

## 四、部署步骤（含补装 Tomcat 9）

下面为示例环境（请按你的实际路径/地址/账号替换对应值）：

| 项 | 值 |
|---|---|
| 应用服务器 | `192.0.2.10`，登录/Tomcat 运行用户 `tomcat` |
| Tomcat 实例目录 | `/opt/tomcat`，HTTP 端口 `8888` |
| Oracle | `192.0.2.20:1521/ORCLPDB1`，账号 `ledger`，密码 `你的密码` |
| 访问地址（对外发布） | `https://ledger.example.com:9443/xfbiderjc/` |
| 访问地址（内网直连） | `http://192.0.2.10:8888/xfbiderjc/` |

> 仓库里只保留 `deploy/tomcat/personal-ledger.properties.example` 模板；本地打出的部署包会把真实数据库连接预填到不入库的 `deploy/tomcat/personal-ledger.properties`，`install.sh` 检测到该文件会自动复制，否则请先按模板填写。**SQL 需事先在数据库执行过，安装脚本不再执行/复制 SQL**。

### 步骤 1：补装 Tomcat 9 程序（`/opt/tomcat` 缺 `bin/`、`lib/` 时）

先解压部署包再补装（包内已带官方 Tomcat 9.0.98 离线包，内网也能装）：

```bash
# 用 tomcat 用户登录服务器后
cd /opt/tomcat
tar -xzf personal-ledger-tomcat-oracle-1.5.1.tar.gz
cd personal-ledger-tomcat-oracle-1.5.1

# 补装到 /opt/tomcat（只需补充缺失的 bin/lib/conf 模板，不动已有 conf/server.xml 和 webapps）
bash deploy/tomcat/install-tomcat9.sh --dir /opt/tomcat
```

说明：

- 安装脚本**不需要 root**，用 `tomcat` 用户执行即可；当前目录没有写权限时按报错提示处理。
- 已有的 `conf/server.xml`、`conf/` 旧文件、`webapps/` 中的应用**全部保留**；补装后应能看到 `bin/catalina.sh`、`bin/startup.sh`、`lib/servlet-api.jar` 等。
- 检查 Java：`java -version`（需 JDK 8 及以上）。若没有 `JAVA_HOME`，把它写入 `setenv.sh`：
  ```bash
  # JDK 路径可用 readlink -f $(command -v java) 去掉末尾 /bin/java 得到
  echo 'export JAVA_HOME=/usr/lib/jvm/java-8-openjdk' >> /opt/tomcat/bin/setenv.sh
  ```
- 不要安装 Tomcat 10/11（本应用基于 `javax.servlet`，只支持 Tomcat 9）。

### 步骤 2：上传并解压部署包（若还没上传）

在本机执行上传，再登录解压：

```bash
scp dist/tomcat/personal-ledger-tomcat-oracle-1.5.1.tar.gz tomcat@192.0.2.10:/opt/tomcat/
ssh tomcat@192.0.2.10
cd /opt/tomcat
tar -xzf personal-ledger-tomcat-oracle-1.5.1.tar.gz
cd personal-ledger-tomcat-oracle-1.5.1
```

> **手机端固定比例**：页面 `viewport` 已设 `maximum-scale=1, user-scalable=no`，并用 CSS `touch-action: pan-x pan-y` 与 JS 拦截双指手势；iOS 壳同时在 `RootViewController` 里关闭了 `WKWebView` 捏合缩放，手机端（浏览器 / 主屏 PWA / iOS App）均不可放大。

> **手机端布局（iPhone 15 Plus 等大屏手机）**：≤1080px 使用 App 化界面——单行标题栏（页面标题 + 同步点 + 「⋯」更多面板）、固定底部标签栏（首页 / 试算 / 贷款 / 现金 / 报表 / 我的）、「我的」二级页顶栏返回键；400–480px 竖屏自动启用大屏字号与 44px 触控尺寸。更新后如手机仍显示旧样式，请强制刷新或在「我的 → 版本与更新」确认版本，资源查询串已升级为 `?v=1.5.1.14`。
>
> **界面布局（2026-12-24）**：报表明细超过 10 笔时自动折叠并显示「展开全部 / 收起明细」按钮（展开时新条目逐条上滑淡入、按钮箭头翻转，收起时按钮闪动并滚回视口、提示不遮挡按钮，配轻提示与安卓轻震动），试算页结果汇总改为指标卡网格，桌面端标题与 KPI 字号加粗加大，按钮、提示文字与输入框聚焦光圈统一为暖珊瑚色系；首页启动先显示「正在加载台账」遮罩，真实台账就绪后再淡出（不闪默认数据）。纯前端样式与交互调整，无需改表或重新执行 SQL。
>
> **现金流视图（2026-12-29，无需改表）**：现金流与报表同步去除「经营收入、房租收入、兼职、红包礼金、居住、娱乐、人情往来、奖金、餐饮、通讯」10 个分类，现金流由 26 个字段精简为 16 个（收入 6 项：工资 / 年终奖 / 投资理财 / 报销 / 补贴 / 其他收入；支出 10 项：交通 / 购物 / 房贷 / 水电燃气 / 医疗健康 / 子女教育 / 保险 / 日常开支 / 社保 / 其他支出），报表「记一笔」分类同步变为收入 6 类、支出 10 类；历史数据中这些分类的金额会自动并入「其他收入 / 其他支出」，总额不变、不再单独展示。现金流页已去除「台账覆盖区间」卡片与底部文字说明，「按还款计划回填」按钮改为权限勾选项（`btnCashLoanFill`）。默认当年只展示当前月份及之后的月份（12 月只显示 1 条、1 月显示 12 条），在年份下拉里重新选择某一年（含重新选择当年）即展示该年全部 12 个月；所有月份卡片默认收起，点击标题展开全部 16 个字段（桌面 6+10 两行对齐、手机 3–4 列自适应），「展开全部 / 收起全部」一键展开当前列表；卡片只显示日期（不再显示「第 N 期」）与收入 / 支出 / 净额 / 余额四项汇总，当前月份固定排在该年第一条并用暖色渐变、左侧强调条与「当期」标签突出显示（如到 2027 年 1 月，2027 年 1 月即为当期置顶）。字段金额不带 `¥` 图标、直接右对齐展示，带千分位与收支配色；支出按正值展示（不显示负号，内部仍按负值计算），聚焦去分隔符并临时恢复 16px 防手机放大、失焦恢复格式；桌面端支出字段按 5 列两行排布，手机端 3–4 列，所有字段金额与汇总值在宽度不足时自动缩小字号，保证整笔金额完整显示、不被截断；未解锁时仅工资 / 年终奖字段与「收入」合计遮罩，净额与余额照常显示。
>
> **报表与现金流互通（本次更新，无需改表）**：原「我的资料」已改版为「报表」，按月展示收入、支出与结余，支持记一笔（支出 10 类 / 收入 6 类，可选预设或自定义分类、备注）、编辑删除、`xlsx / csv` 批量导入（先预览后确认）与导入模板下载；另有「与『我的现金流』同步」开关（存于台账 JSON 的 `report.cashSync`）、「分类占比」环形图与「月度结余走势」折线面积图，工资 / 年终奖金额默认隐藏为 `●●●●●●`，点「解锁金额」输入当前账户访问密码后显示；未解锁时报表「本月收入」「本月结余」与「年累计」的收入 / 结余也以 `●●●●●●` 隐藏，趋势图与结余走势不含工资 / 年终奖，解锁后恢复。**现金流字段精简为 16 个**（收入 6 项 / 支出 10 项）并与记一笔分类一一对应：报表记一笔 / 导入会按记账日期所在月份实时写入「我的现金流」对应字段，编辑或删除会按差额回冲（自定义分类计入「其他收入 / 其他支出」，超出 2024-05 至 2040-12 的月份仅记入报表）；开启现金流同步时已扣回这部分金额，不会重复统计。**现金流台账自 2024-05-20 起至 2040-12-20 共 200 期，其中 2024-05 ~ 2026-11 历史月份仅计入工资 7706 元/月**（不含其它默认收支），`2026-12` 起沿用默认月度金额；「批量填写月度金额」与「恢复默认金额」不会覆盖历史月份，报表开启同步后 2024-05 起的工资也会计入（默认隐藏，解锁后可见）。数据仍保存在台账 JSON 的 `report.entries`、`report.cashSync` 与 `cash.months` 中，沿用现有 `ledger_state` 接口与 `payload` 字段，Oracle / MySQL 均无需改表或重新执行 SQL；旧版资料数据与旧现金流数据（新增字段按 0 补齐）保留兼容。菜单权限键由 `docs` 改为 `report`，旧配置里的 `docs:false` 会自动映射为隐藏「报表」。
>
> **密码复杂度与登录页（本次更新，无需改表）**：管理员可在「设置 → 账户与数据 → 密码复杂度」选择宽松（4-8 位纯数字）/ 标准（默认：至少 8 位，含小写字母和数字）/ 严格（至少 10 位，含大小写字母、数字、特殊字符）/ 自定义规则；策略保存在 `APP_META` 的 `pwd_policy` 行（不存在时按默认标准规则），只作用于新设 / 修改 / 重置密码，已有旧密码仍可登录。登录页已加入图标输入框、显示/隐藏密码、错误提示、加载态、大写锁定提示与首次创建时的实时密码规则清单。

> **只想更新手机端/网页应用（不上传整个部署包）**：把 `dist/tomcat/xfbiderjc-1.5.1.zip`（或整个 `xfbiderjc/` 文件夹）上传到服务器，停 Tomcat 后解压/复制到 `/opt/tomcat/webapps/xfbiderjc/`（覆盖旧目录），并把 `webapps/xfbiderjc.war` 移走，再启动 Tomcat 即可。或者上传新的完整部署包后执行 `bash deploy/tomcat/install.sh --restart`（脚本会自动备份旧目录、移走旧 WAR、复制新目录并重启）。

### 步骤 3：确认数据库建表脚本已执行

在数据库侧确认已按本文第三节执行：`sql/oracle-create-user.sql`（SYSDBA）→ `sql/oracle-schema.sql`（`ledger` 用户，表空间 `LEDGER_DATA`）→ `sql/oracle-data.sql`（导入当前数据）。`oracle-data.sql` 已带现有 3 个账号、2 份台账与变更日志，导入后可直接用原账号密码登录；若跳过数据脚本则是空库，首次访问需创建管理员。**Tomcat 部署时不再执行/复制 SQL**。

### 步骤 4：执行部署脚本（部署展开目录 + 配置 + 端口 8888）

```bash
bash deploy/tomcat/install.sh
```

脚本会自动完成：

1. 把 `xfbiderjc/` 目录部署到 `/opt/tomcat/webapps/xfbiderjc/`（旧的 `xfbiderjc` 目录和旧 `xfbiderjc.war` 先移到 `webapps-backup/<时间戳>/`，不动 `ROOT`；旧 WAR 移走后 Tomcat 不会再从 WAR 重新解压覆盖）；
2. 把 `deploy/tomcat/personal-ledger.properties`（本地部署包内已预填，不入库；没有则先由 `.example` 复制并填写）复制到 `/opt/tomcat/conf/personal-ledger.properties`（文件已存在则保留不覆盖，占位值会提示修改）；
3. 将 `conf/server.xml` 中第一个 `<Connector>`（HTTP）端口改为 `8888`，改前备份 `server.xml.bak.<时间戳>`（`TOMCAT_PORT=keep` 可跳过不改）；
4. 复制 `ojdbc8.jar` 到 Tomcat 的 `lib/`（可选，应用内已自带驱动；无权限会跳过，不影响使用）。

执行完核对配置与端口：

```bash
cat /opt/tomcat/conf/personal-ledger.properties   # 应看到 192.0.2.20 / ORCLPDB1 / ledger
grep -n '<Connector' /opt/tomcat/conf/server.xml  # HTTP Connector port="8888"
```

### 步骤 5：启动 / 重启 Tomcat

```bash
sh /opt/tomcat/bin/shutdown.sh 2>/dev/null || true
sleep 2
sh /opt/tomcat/bin/startup.sh
tail -f /opt/tomcat/logs/catalina.out
```

也可以把部署和重启一次做完：

```bash
bash deploy/tomcat/install.sh --restart
```

（安装脚本可重复执行；只做重启也可 `TOMCAT_BIN=/opt/tomcat/bin bash deploy/tomcat/install.sh --restart`。若 Tomcat 由 systemd 管理：`sudo systemctl restart tomcat` 或 `tomcat9`。）

### 步骤 6：验证

```bash
curl -s http://127.0.0.1:8888/xfbiderjc/api/health
```

正常返回 `"ok":true`、`"version":"1.5.1"`、`"db":{"ok":true,"schemaVersion":"3",...}`。若返回 503，看返回的 `message`（连接不上 Oracle / 表不存在）以及 `logs/catalina.out`。

浏览器访问对外发布地址 `https://ledger.example.com:9443/xfbiderjc/`（内网可直连 `http://192.0.2.10:8888/xfbiderjc/`），首次会提示创建管理员（用户名 2-32 位，密码默认至少 8 位并需包含小写字母和数字；创建后管理员可在「设置 → 账户与数据 → 密码复杂度」调整规则）。若走服务器直连地址，请确认防火墙放行 `8888`（见第六节）。

对外发布健康检查（当前已部署实例应返回 `ok:true`、`version:1.5.1`、`db.ok:true`）：

```bash
curl -s https://ledger.example.com:9443/xfbiderjc/api/health
```

> 该地址经反向代理（HTTPS 9443 → Tomcat 8888，保留 `/xfbiderjc` 路径）；应用前端资源与 API 均为相对路径、Cookie Path 按上下文生成，无需为对外域名额外改应用或配置（`session.secure` 留 `false` 时同样可正常登录）。

---

### 通用说明（其他环境 / 重复部署参考）

以下为脚本通用行为，适用于不同路径/端口：

- `install.sh` 自动探测 Tomcat 目录：`/opt/tomcat`、`$HOME/tomcat`、`/usr/local/tomcat`、`/var/lib/tomcat9`、`/var/lib/tomcat10`、`/opt/apache-tomcat-*`，并支持部署包解压在 Tomcat 目录内时向上查找；判断依据是存在 `webapps`，或同时有 `bin/catalina.sh` 与 `conf`。找不到时设置 `CATALINA_HOME=/你的/tomcat`。当前用户必须对 `$CATALINA_BASE/webapps` 有写权限。
- 文档/SQL 不再复制到 Tomcat 目录；说明文档复制到 `$TOMCAT_BASE/personal-ledger`（非 root 时），可用 `LEDGER_HOME=/可写目录` 覆盖；不可写则跳过，不影响部署。
- 若 `conf` 目录不可写（如发行版包安装时属 root）：配置改写到 `$CATALINA_BASE/personal-ledger.properties`，并在 `$CATALINA_BASE/bin/setenv.sh` 追加 `-Dledger.config=该文件`；`bin` 也不可写时按提示由管理员在启动参数里加上 `-Dledger.config=...`。
- 若 `conf/personal-ledger.properties` 由 root 创建导致 Tomcat 读不到，用 root 修正属主：
  ```bash
  sudo chown $(stat -c '%U:%G' /opt/tomcat/webapps) /opt/tomcat/conf/personal-ledger.properties
  sudo chmod 640 /opt/tomcat/conf/personal-ledger.properties
  ```
- 安装脚本不会重启 Tomcat，除非追加 `--restart`；`--restart` 用 `sh` 调用 `shutdown.sh`/`startup.sh`（不要求执行位），找不到时回退 `catalina.sh stop/start`，仍找不到会打印诊断与手动重启命令。
- 端口默认改为 `8888`，`TOMCAT_PORT=8080` 可指定其他端口，`TOMCAT_PORT=keep` 跳过；改前备份 `server.xml.bak.<时间戳>`，重启后生效。
- 修改配置示例（路径以脚本实际输出为准）：

```properties
db.url=jdbc:oracle:thin:@//192.0.2.20:1521/ORCLPDB1
db.user=ledger
db.password=你的数据库密码
session.cookie=wb_lid
session.rememberDays=7
session.idleHours=12
session.secure=false
app.env=production
github.owner=misilijianchang
github.repo=personal-ledger
github.token=
```

### 手动部署（不用 install.sh）

```bash
# 1. 先停 Tomcat，把旧的 webapps/xfbiderjc 与 webapps/xfbiderjc.war 移走备份
#    再把展开目录整个复制到 webapps/（上下文 /xfbiderjc/）
cp -a xfbiderjc /你的/tomcat/webapps/xfbiderjc
# 2. 配置
cp deploy/tomcat/personal-ledger.properties.example /你的/tomcat/conf/personal-ledger.properties
vi /你的/tomcat/conf/personal-ledger.properties
#    若 Tomcat 不是以 root 运行，把配置交给 Tomcat 属主：
#    chown $(stat -c '%U:%G' /你的/tomcat/webapps) /你的/tomcat/conf/personal-ledger.properties
# 3. 改端口（可选，默认示例是 8080，可改 8888）
sed -i 's/<Connector port="8080"/<Connector port="8888"/' /你的/tomcat/conf/server.xml
# 4. 重启 Tomcat（用 Tomcat 运行用户）
sh /你的/tomcat/bin/shutdown.sh; sleep 2; sh /你的/tomcat/bin/startup.sh
```

## 五、可选：使用 Tomcat JNDI 连接池（推荐生产）

默认模式每次数据库操作新建 JDBC 连接（个人使用足够）。生产多人使用时建议配置 Tomcat JNDI 连接池：

```bash
# 1. ojdbc8 放到 Tomcat lib（install.sh 已自动复制；手动部署时复制 lib/ojdbc8.jar）
sudo cp lib/ojdbc8.jar /opt/tomcat/lib/

# 2. 写 context 文件（参考 deploy/tomcat/xfbiderjc.xml.example；文件名要与应用目录名一致，即 xfbiderjc.xml）
sudo mkdir -p /opt/tomcat/conf/Catalina/localhost
sudo cp deploy/tomcat/xfbiderjc.xml.example /opt/tomcat/conf/Catalina/localhost/xfbiderjc.xml
sudo nano /opt/tomcat/conf/Catalina/localhost/xfbiderjc.xml   # 修改 url / username / password

# 3. 重启 Tomcat
```

应用启动时会优先查找 `java:comp/env/jdbc/personalLedger`，找到即使用连接池；未配置则回退读取 `conf/personal-ledger.properties` 直连。使用 JNDI 后 `personal-ledger.properties` 里的 `db.*` 可以留空或忽略。

如果 `xfbiderjc.xml` 配置了但启动日志提示找不到数据源，检查：文件名是否与应用目录名一致（`conf/Catalina/localhost/xfbiderjc.xml`）、驱动是否在 `$CATALINA_HOME/lib/ojdbc8.jar`、`factory` 属性是否与 Tomcat 版本匹配（Tomcat 9 自带 `tomcat-jdbc` 与 `tomcat-dbcp`）、以及 Tomcat 日志 `logs/catalina.out`。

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

台账中的日期（记账日期、日程、创建时间）按 JVM 默认时区显示。建议统一为 Asia/Shanghai：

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

旧版的账号、台账（含报表记账记录）、旧资料、日程都存在 MySQL 中，新版本使用 Oracle，无法直接复用数据库文件，推荐：

1. 在旧版界面登录 → 「设置 → 备份与恢复」导出 JSON 备份文件（或管理员逐用户导出 `GET /api/state/export`）；
2. 在新版（Tomcat + Oracle）首次访问创建管理员，按需创建其他用户与权限；
3. 登录对应用户 →「备份与恢复」导入该 JSON 备份。

说明：密码哈希算法（scrypt）两端完全兼容，但由于数据库不同，账号需重新创建；旧版导出的 JSON 不含密码。用户权限需在新版「用户管理」中重新设置一次。

## 九、常见问题排查

| 现象 | 排查 |
|---|---|
| 访问 `/` 404 或样式/接口丢失 | 应用部署在 `/xfbiderjc/` 上下文（`webapps/xfbiderjc/`），请访问 `https://ledger.example.com:9443/xfbiderjc/`（内网 `http://服务器IP:8888/xfbiderjc/`）；只有把目录改名为 `ROOT`（并移走 `ROOT.war`）才走根路径。若 `/xfbiderjc/` 能开但样式 404，说明是旧版本文件，请用本包 `xfbiderjc/` 整体覆盖。若上传新目录后仍是旧页面，检查 `webapps/` 下是否还残留 `xfbiderjc.war`（删掉/移走并重启） |
| 启动报 `ClassNotFoundException: javax.servlet.http.HttpServlet` 或 `NoClassDefFoundError: javax/servlet/...` | 用了 Tomcat 10/11；请换 **Tomcat 9.x** |
| `/xfbiderjc/api/health` 503，`无法连接 Oracle` | 检查 Oracle 监听（`lsnrctl status`）、`db.url` 主机/端口/服务名；用 `tnsping` 或 `sqlplus ledger/密码@//127.0.0.1:1521/ORCLPDB1` 验证 |
| `/xfbiderjc/api/health` 503，`数据表不存在` | 没有以 `ledger` 用户执行 `sql/oracle-schema.sql`，或表建在了别的 schema；确认 `SELECT TABLE_NAME FROM USER_TABLES` 在 `LEDGER` 下有 7 张表 |
| 报 `ORA-01950: no privileges on tablespace 'USERS'` 或 `对表空间 'LEDGER_DATA' 无权限` | 说明应用账号（如 `ledger`）的默认表空间仍是 `USERS`，且对 `USERS` 没有配额（或缺少 `LEDGER_DATA` 配额）。以 **SYSDBA** 执行（把 `ledger` 换成实际应用账号）：`ALTER USER ledger DEFAULT TABLESPACE LEDGER_DATA QUOTA UNLIMITED ON LEDGER_DATA;`，再以 `ledger` 登录，先执行 `oracle-drop.sql` 清理可能残留的部分对象（提示不存在可忽略），然后依次重跑 `oracle-schema.sql`、`oracle-data.sql`。新版 `oracle-schema.sql` 已对所有表/索引显式写 `TABLESPACE LEDGER_DATA`，不会再落到 `USERS`。若是 `oracle-create-user.sql` 的 `CREATE USER` 报错，改用 `sqlplus / as sysdba` 或 `sys/密码@... as sysdba` 执行；若报 `ORA-00959 表空间不存在`，说明库中没有 `LEDGER_DATA`，请 DBA 先建该表空间或把脚本里的表空间名改成实际名称 |
| `ORA-01017 用户名或密码不正确` | `personal-ledger.properties` 的 `db.user` / `db.password` 与 `oracle-create-user.sql` 不一致；注意密码大小写与引号 |
| `ORA-12514 服务名不正确` | `db.url` 里的 `ORCLPDB1` 换成实际 PDB 服务名（`lsnrctl status` 查看） |
| 页面能开但登录后马上掉线 | 用 HTTP 访问却设置了 `session.secure=true`；改回 `false` 重启 |
| 配置文件不生效 | 文件应在 `${catalina.base}/conf/personal-ledger.properties`；用 `-Dledger.config=/path` 可覆盖；若启用了 JNDI 则 JNDI 优先 |
| Tomcat 目录没有 `bin/`（或 `--restart` 提示「未找到 shutdown.sh / startup.sh」） | 很可能是缺 Tomcat 程序（实例目录只有 `conf/`、`webapps/`）。先补装 Tomcat 9：`bash deploy/tomcat/install-tomcat9.sh --dir /opt/tomcat`（包内自带 `apache-tomcat-9.0.98.tar.gz` 离线包，只补缺失文件不覆盖已有 `conf/server.xml` 和 `webapps`），再 `sh /opt/tomcat/bin/startup.sh` 或 `bash deploy/tomcat/install.sh --restart`。下面一行是补装后仍找不到脚本时的排查 |
| `--restart` 提示「未找到 shutdown.sh / startup.sh」 | 脚本改为用 `sh` 调用（脚本无可执行权限也能用），并依次在 `$CATALINA_BASE/bin`、`$CATALINA_HOME/bin`、`TOMCAT_BIN` 找 `shutdown.sh`/`startup.sh`，找不到时回退 `catalina.sh stop/start`。若仍提示，查看 `ls -la /你的tomcat/bin` 与 `ps -ef \| grep [c]atalina`（从进程参数看真实 `catalina.base`），手动执行 `/你的tomcat/bin/shutdown.sh; sleep 2; /你的tomcat/bin/startup.sh`（无执行权限前面加 `sh`），或 `systemctl restart tomcat`。也可 `TOMCAT_BIN=/实际的/tomcat/bin bash deploy/tomcat/install.sh --restart` 只做重启 |
| 500 报中文乱码 | 确认 `WEB-INF/classes/version.properties` 是最新构建，以及 Tomcat 启动参数 `-Dfile.encoding=UTF-8` |
| 更新检查失败 | Tomcat 服务器需能访问 `api.github.com`；离线不影响台账功能 |
| 日期差 8 小时 | 按第七节设置 JVM 时区并重启 Tomcat |
| 建表报 `ORA-02000: 缺失 ALWAYS 关键字` | 这说明当前 Oracle 是 11g，而旧版建表脚本使用了 12c+ 的 `IDENTITY` 列。请使用本包最新的 `sql/oracle-schema.sql`（已改为序列实现，无触发器、无 PL/SQL 块），重新部署应用即可；若已残留部分表，先执行 `sql/oracle-drop.sql` 再重跑 |
| 建表/删表报 `ORA-00900: 无效 SQL 语句` | 旧版脚本含 PL/SQL 触发器块和 `/` 分隔符，在 DBeaver 等客户端整段执行时 `/` 或块内分号会被当成独立语句发给 Oracle。请改用本包最新脚本（纯普通 SQL 语句，无 `/`、无触发器）；执行时整段运行即可 |
| 建表报 `ORA-00955 名称已由现有对象使用` | 上次建表中途失败留下同名对象（如 `APP_META`）或重复执行；先执行 `sql/oracle-drop.sql` 再重新执行 `sql/oracle-schema.sql` |
| 启动/健康检查报 `ORA-28040`、`No matching authentication protocol` 或驱动不兼容 | 老版本 11g（低于 11.2.0.4，如 11g XE 11.2.0.2）与 `ojdbc8` 可能不兼容。按下方步骤用包内备用驱动 `lib/ojdbc6-11.2.0.4.jar` 替换 `xfbiderjc/WEB-INF/lib/ojdbc8.jar` 后重新部署 |
| 忘记管理员密码 | 用 SQL 直接重置：先算出新哈希（或临时新建账户），生产可用 `sqlplus` 操作 `APP_USER`；更简单的方式是保留旧密码或重新创建用户后由其他管理员重置。若只有一个管理员且忘记密码，可清空 `APP_USER`（会级联删除全部台账数据，慎用）后重新初始化 |

### 备用 JDBC 驱动（仅老版本 11g 需要）

如果数据库是早期 11g（低于 11.2.0.4）且 `ojdbc8` 连接报 `ORA-28040` 等错误，用包内 `lib/ojdbc6-11.2.0.4.jar` 替换应用里的驱动：

```bash
PKG=/解压后的personal-ledger-tomcat-oracle-1.5.1   # 改成你的实际解压目录
cp "$PKG/lib/ojdbc6-11.2.0.4.jar" "$PKG/xfbiderjc/WEB-INF/lib/ojdbc8.jar"  # 文件名保持 ojdbc8.jar，内容换成 ojdbc6 驱动
# 重启 Tomcat（或执行 bash "$PKG/deploy/tomcat/install.sh" --restart 重新部署）
sh /opt/tomcat/bin/shutdown.sh; sleep 2; sh /opt/tomcat/bin/startup.sh
```

`WEB-INF/lib/ojdbc8.jar` 只是驱动 jar 的存放位置，文件名不影响驱动加载；确认 Tomcat 的 `lib/` 里也有同一驱动（`install.sh` 复制的那份），避免两份不同版本驱动同时加载。

## 十、安全建议

- 默认密码规则为至少 8 位且需包含小写字母和数字，建议保持「标准」或切到「严格」；**不要直接暴露在公网**：建议只开内网 / 安全组白名单，或配置 Tomcat HTTPS（`server.xml` 的 SSL Connector，证书可用 certbot 或企业证书）并把 `session.secure=true`。
- 应用自带同 IP 连续 5 次失败锁定 60 秒的保护，但不足以防御分布式爆破。
- 配置文件含数据库密码，保持 `640` 权限，仅 Tomcat 运行用户可读。
- 定期用 Oracle 官方方式备份，并验证可恢复。
