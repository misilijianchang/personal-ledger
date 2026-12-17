# 更新日志

> 每个版本的改动都记在这里：安装包内的「设置 → 版本与更新」会直接读取本文件，GitHub Release 的说明也取对应段落。

## v1.5.1 · 2026-12-15

- **手机端 App 化改版（参考同花顺）**：手机端导航改为**固定底部标签栏**（图标在上、文字在下，选中变主题色），二级入口精简为「首页 / 试算 / 贷款 / 现金 / 资料 / 我的」；顶部新增 App 式标题栏（应用名 + 当前页标题 + 同步状态 + 横向滑动的操作胶囊）；「我的」新增手机端总览页（账户卡片 + 版本与更新、皮肤外观、备份与恢复、菜单与按钮、账户与数据、手机端、用户管理分组列表）；手机端移除「日程安排」入口与首页近期日程卡片；首页 Hero、快捷入口（三列图标）、KPI、负债构成、下期还款及试算/贷款/现金/资料页面均针对窄屏收紧间距与字号，桌面端布局与文案保持不变。
- **iOS 未签名包恢复发布（1.5.1 / build 8）**：默认服务器地址改为当前对外发布地址 `https://ledger.example.com:9443/xfbiderjc`，首次打开直接进入台账，无需手动填地址；仍支持在设置页/加载失败页改地址（摇一摇或「修改服务器地址」）。恢复 GitHub Actions 的 macOS 自动出包工作流（`.github/workflows/ios-ipa.yml`），产物为未签名 `LedgerApp-unsigned-1.5.1.ipa`。
- **自动更新不再因为直连超时失败**：下载安装包时先试 GitHub 直连，超时或失败会自动改走 **GitHub API 资产通道**，再失败继续回退到多条加速线路，哪条通就走哪条；建连超时从 30 秒缩短为 8 秒，切换线路时进度清零重下，不再一次 `ETIMEDOUT` 就整段报错。
- **下载失败可手动选线路**：有新版本时，更新卡片下方新增「备用线路」链接（线路 1～3），桌面端用系统浏览器、网页端用新标签页打开，直接下载对应安装包。
- **修正「下载最新版」在桌面端的打开方式**：改为在系统浏览器打开下载链接，不再把应用窗口跳到下载地址。
- **Tomcat + Oracle 部署版（独立部署包）**：同一版本另提供 Tomcat 9 + Oracle 部署包（Java WAR，无需 Node.js / Nginx），兼容 **Oracle 11g 及以上**（建表脚本用序列生成主键，纯普通 SQL，不依赖 12c 专属语法）。
- **对外发布地址**：文档补充当前发布链接 `https://ledger.example.com:9443/xfbiderjc/`（反向代理 HTTPS 9443 → Tomcat 8888，保留 `/xfbiderjc` 路径；内网直连仍为 `http://192.0.2.10:8888/xfbiderjc/`）。
- **Tomcat 9 补装支持**：新增 `deploy/tomcat/install-tomcat9.sh`（非 root，可直接补进只有 `conf/`、`webapps/` 的实例目录，只补缺失的 `bin/`、`lib/`、`conf/` 模板，不覆盖已有配置与应用），部署包内置 `apache-tomcat-9.0.98.tar.gz` 离线包，内网可装；README 补充从补装 Tomcat 9 到部署验证的完整步骤。
- **表空间兼容修正**：`oracle-schema.sql` 中全部 7 张表与 5 个索引显式指定 `TABLESPACE LEDGER_DATA`，解决应用账号默认表空间为 `USERS`、无配额时报 `ORA-01950: no privileges on tablespace 'USERS'`；`oracle-create-user.sql` 与 README 补充已有账号（如 `ledger`）的 `ALTER USER ... DEFAULT TABLESPACE LEDGER_DATA QUOTA UNLIMITED ON LEDGER_DATA;` 修复步骤。
- **Oracle 数据导入脚本**：新增 `sql/oracle-data.sql`（由 `scripts/export-oracle-data.js` / `npm run db:export-oracle` 从当前 MySQL 导出），包含现有账户（保留密码哈希与权限）、台账 JSON、变更日志；不迁移登录会话，末尾按 `MAX(ID)+1` 重置序列，可重复执行；部署包已一并附带。
- 版本号升至 **v1.5.1**。

## v1.5.0 · 2026-12-15

- **权限与用户绑定**：菜单权限、按钮权限从各账户的台账数据迁出，改存账户表 `app_user.perms`（数据库结构 v3，旧权限自动迁移），每个用户一份、互不影响；重新登录或换设备登录同一账户时权限跟随账户。
- **管理员可为每个用户单独设权限**：用户管理里每位用户新增「权限」按钮，弹窗中单独勾选该用户的菜单权限与按钮权限并保存；有自定义权限的用户带「自定义权限」标记。设置页「菜单与按钮」同样只作用于当前登录账户并即时保存。
- **停止更新 iOS 包**：移除 GitHub Actions 的 ipa 构建工作流，版本脚本不再同步 `ios/project.yml`；后续版本只发布 Windows 安装版与便携版，不再产出和上传 ipa。
- 版本号升至 **v1.5.0**。

## v1.4.0 · 2026-12-15

- **设置页重新排版**：每个分类收进左侧「设置」二级菜单——版本与更新、皮肤外观、备份与恢复、菜单与按钮、账户与数据、手机端、用户管理（仅管理员）；一次只显示一个分类，统一为卡片式分段布局。窄屏（手机 / 平板）侧栏二级菜单收起时，设置页顶部显示横向胶囊分类条，同样一键切换。
- **新增 5 款皮肤**：玫瑰豆沙、暮霭紫、蜜糖金、靛夜蓝、薄荷青，加上原有 4 款共 **9 款**；皮肤卡片改成带迷你界面预览的样式，点选即时生效并随账户同步。
- **去除发布页入口**：更新卡片不再显示「打开发布页」，只保留「检查更新 / 下载并安装 / 下载最新版」；「下载最新版」直接指向安装包文件，不再跳转发布页。
- 版本号升至 **v1.4.0**。

## v1.3.1 · 2026-12-15

- **一键自动更新**：Windows 安装版在设置页点一下「检查更新」，只要发现 GitHub 上有新版本，就会直接开始下载安装包、显示进度，下载完成后自动停止本地服务、静默安装并重启为新版本，不需要再点第二次。
- **更新通道打通**：GitHub 仓库改为公开，应用内匿名即可读取最新 Release 与更新说明，无需配置令牌；「下载并安装 / 下载最新版」均可直达对应安装包。
- **更新提示文案同步**：设置页说明与失败提示更新为一键自动更新流程；便携版与网页版仍保留「下载最新版」手动更新方式。
- 版本号升至 **v1.3.1**。

## v1.3.0 · 2026-12-15

- **设置新增「版本与更新」**：显示当前版本号与构建时间，一键检查 GitHub 最新发布；有新版本时直接在页面里给出提示。
- **本次更新内容**：更新日志内置进应用，设置页可展开查看当前版本与历史版本的全部改动，不用再翻提交记录。
- **GitHub 发布页直达**：新增「打开发布页」「下载最新版」入口，一键跳到 Releases 页面下载 Windows 安装包 / 便携版 / iOS 未签名包。
- **桌面端自动更新**：Windows 桌面版发现新版本后，可在应用内下载安装包并静默安装，自动停掉本地服务、重启为新版本；便携版与网页版仍走发布页下载。
- **托盘菜单增强**：新增「检查更新（设置页）」「GitHub 发布页」；「关于」弹窗同步显示本次更新内容、构建时间与仓库地址。
- 版本号升至 **v1.3.0**，静态资源缓存参数自动跟随。

## v1.2.0 · 2026-12-15

- **整体界面精修**：登录页改为品牌展示 + 登录表单双栏；工作台新增快捷入口、Hero 光晕与 KPI 分色图标；全局加入纸感点阵背景、入场动效与胶囊按钮。
- **移动端体验**：手机端导航条自动让开灵动岛 / 刘海；窄屏下优化顶栏、KPI 与快捷入口排布，无横向溢出。
- **提前还款预测**：我的贷款新增只读测算（针对某笔贷款、第 N 期后提前还款），支持「缩短期限」与「减少月供」两种方式，不写入、不改动任何现有数据。
- **金额默认隐藏**：登录后工资、年终奖默认显示为圆点，点击「解锁金额」验证密码后才显示。
- **版本号体系**：`npm run release:win` 每次打包自动递增版本，登录页、窗口标题、托盘、构建信息统一显示。

## v1.1.0 · 2026-12-15

- 新增 `scripts/version.js` 版本号工具：一次升级同步 `package.json`、登录页兜底标签、iOS 工程版本与构建时间。
- 静态资源引用统一带 `?v=版本号`，解决浏览器强缓存导致更新后样式 / 脚本新旧混搭。
- 登录页底部、启动画面、窗口标题、托盘提示与「关于」弹窗均展示版本号与构建时间。

## v1.0.0 · 2026-12-15

- **Windows 桌面端**：Electron 壳 + 内置 MySQL，安装后双击即用；支持托盘常驻、单实例、优雅关闭数据库。
- **数据目录可配置**：`%APPDATA%\资金台账\config.json` 可通过 `ledgerHome` 复用命令行版已有数据。
- **iOS 未签名包**：GitHub Actions 自动构建 ipa，支持安全区自适应与服务器地址配置。
- 核心台账能力：房贷利率试算、我的贷款、逐月现金流、资料与日程、备份与恢复、多用户与权限。

## 2026-12-17 部署方式改为展开目录（不再需要 WAR）
- `tomcat/build.sh` 默认产物改为 `dist/tomcat/xfbiderjc/` 展开式应用目录（`--war` 才额外生成 WAR）
- 新增应用上传包：`dist/tomcat/xfbiderjc-1.5.1.zip`、`dist/tomcat/xfbiderjc-1.5.1.tar.gz`（解压即得 `xfbiderjc/`，直接放进 `webapps/`）
- `deploy/tomcat/install.sh` 优先部署展开目录：备份旧 `webapps/xfbiderjc`，移走旧 `webapps/xfbiderjc.war`（避免 Tomcat 再从 WAR 重新解压覆盖），复制新目录；旧 WAR 包仍兼容
- 部署包内改为直接包含 `xfbiderjc/` 目录，不再包含 `xfbiderjc.war`

## 2026-12-17 手机端禁止放大（固定比例）
- `public/index.html` viewport 增加 `minimum-scale=1.0, maximum-scale=1.0, user-scalable=no`
- `public/assets/css/app.css` 对 `html`、`body` 及其子元素设置 `touch-action: pan-x pan-y`，禁止双指/双击缩放
- `public/assets/js/boot.js` 拦截 `gesturestart/gesturechange/gestureend` 与多指 `touchmove`
- iOS 壳 `RootViewController.swift` 关闭 `WKWebView` 的 `pinchGestureRecognizer`、`bouncesZoom`，缩放比例固定为 1（需重装新版 IPA 才对该壳生效）

## 2026-12-17 手机端禁止放大（固定比例）
- `public/index.html` viewport 增加 `minimum-scale=1.0, maximum-scale=1.0, user-scalable=no`
- `public/assets/css/app.css` 对 `html`、`body` 及其子元素设置 `touch-action: pan-x pan-y`，禁止双指/双击缩放
- `public/assets/js/boot.js` 拦截 `gesturestart/gesturechange/gestureend` 与多指 `touchmove`
- iOS 壳 `RootViewController.swift` 关闭 `WKWebView` 的 `pinchGestureRecognizer`、`bouncesZoom`，缩放比例固定为 1（需重装新版 IPA 才对该壳生效）
