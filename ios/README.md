# iOS 壳工程（产出未签名 ipa）

把台账页面装进一个原生 App，得到一个可以 sideload 安装的 `.ipa`。

## 先说清楚一件事

**Windows 上编不出 ipa。** 这不是工具选的不好，是硬限制：ipa 里装的是给 iPhone 用的 arm64 机器码，必须有 Apple 的 iOS SDK 和 `xcodebuild` 才能生成，而这两样只在 macOS 上。Windows 能做的只有「签名和安装」（Sideloadly 有 Windows 版），编译这一步绕不过去。

所以这个目录提供的是一条**能真正产出 ipa 的完整链路**，把「需要 macOS」这一步外包出去：

| 你有 | 走的路径 | 一次出包耗时 |
|---|---|---|
| 一台 Mac（或借的） | `./scripts/build-ios.sh` | 约 1 分钟 |
| GitHub 账号（免费即可） | 推仓库 → Actions → Run workflow | 约 3–5 分钟，之后每次改代码自动出包 |

两条路产出的 ipa 完全一样。

## 路径 A：有 Mac

```bash
brew install xcodegen          # 只需一次
./scripts/build-ios.sh
```

产物：`dist/LedgerApp-unsigned.ipa`

脚本做的事：生成 Xcode 工程 → Release 编译（arm64，关闭签名）→ 把 `.app` 塞进 `Payload/` 打成 zip 并改名 ipa。

想用图形界面调：`cd ios && xcodegen generate && open LedgerApp.xcodeproj`。

## 路径 B：没有 Mac，用 GitHub Actions

仓库里已经带好 `.github/workflows/ios-ipa.yml`，用的是 GitHub 免费的 macOS 机器。

1. 在 GitHub 新建一个 **私有** 仓库（Private，避免台账代码公开）
2. 把本项目推上去，注意 `.env`、`.data/`、`node_modules/` 已在 `.gitignore` 里，不会被一起上传：

```bash
git remote add origin https://github.com/<你的账号>/<仓库名>.git
git push -u origin main
```

3. 打开仓库的 **Actions** 标签 → 左侧选 **Build unsigned IPA** → 右侧 **Run workflow**
4. 等 3–5 分钟，跑完在页面底部 **Artifacts** 下载 `LedgerApp-unsigned-ipa`
5. 解压得到 `LedgerApp.ipa`

以后每次改 `ios/` 下的代码并 push，会自动重新构建。

## 拿到 ipa 之后：签名与安装

未签名 ipa 双击是装不上的，需要用工具用自己的 Apple ID 重签。**这一步在 Windows 上就能做**。

| 工具 | 平台 | 说明 |
|---|---|---|
| **Sideloadly** | Windows / Mac | 最省事，连上 iPhone 填 Apple ID 即可，自动重签并安装 |
| AltStore / SideStore | Windows / Mac | 装一次之后可以无线续签，适合长期用 |
| 爱思助手 | Windows | 国内常用，功能更杂 |
| TrollStore | 仅特定系统版本 | 免签名常驻，看系统版本是否支持 |

前提：电脑装好 iTunes（提供 Apple 设备驱动），iPhone 用数据线连电脑，手机上信任这台电脑。

**免费 Apple ID 的限制**：签名 7 天过期，到期要重新签一次（Sideloadly 重跑一遍即可，数据不丢）。这是 Apple 的规则，跟工程无关。想摆脱 7 天，只有两条路：付费开发者账号（688 元/年，可签 1 年），或者用 `TrollStore`（受系统版本限制）。

## 工程结构

```
ios/
├─ project.yml                      XcodeGen 配置（工程文件是生成物，不进版本库）
├─ LedgerApp/
│  ├─ AppDelegate.swift             @main 入口
│  ├─ RootViewController.swift      全屏 WKWebView、进度条、下拉刷新、加载失败兜底
│  ├─ OfflineView.swift             连不上服务器时的重试/改地址界面
│  ├─ ServerSetupViewController.swift  服务器地址设置表单
│  ├─ AppConfig.swift               地址的持久化与规范化
│  ├─ Info.plist                    允许 http、本地网络权限说明、启动屏
│  └─ Assets.xcassets/              1024 应用图标（取自 PWA 图标，无透明通道）
```

## 几个设计决定

**默认地址**由 `ios/LedgerApp/AppConfig.swift` 的 `defaultServer` 控制，仓库里默认留空（不保存真实线上地址）：首次启动会打开地址设置页，用户填写一次后保存在本机；也可以在打包前把 `defaultServer` 改成自己的服务地址（示例：`https://ledger.example.com:9443/xfbiderjc`），首次启动即可直接加载。设置页也可改成局域网地址（如 `http://192.0.2.10:8888/xfbiderjc`）。

**地址可以改**。电脑换 Wi-Fi、路由器重新分配 IP 之后，App 里摇一摇手机就能改（这是隐藏入口，因为页面上没地方放设置按钮）。加载失败页也有「修改服务器地址」。

**默认 HTTPS，同时允许 http**。对外服务建议使用 HTTPS；`Info.plist` 仍保留 `NSAllowsArbitraryLoads`，方便填写局域网明文 http 地址调试。上架 App Store 会被问，自签安装不受影响。

**本地网络权限**。iOS 14 起访问局域网要授权，`NSLocalNetworkUsageDescription` 已写好，首次连接时系统弹窗会显示这段说明。

**不缓存页面**。所有数据都在服务端 MySQL，App 只当渲染层，不在本地存任何台账数据。

## 改 Bundle ID / 显示名

| 项 | 位置 |
|---|---|
| Bundle ID | `project.yml` → `PRODUCT_BUNDLE_IDENTIFIER`（默认 `com.ljc.ledger`） |
| 桌面显示名 | `Info.plist` → `CFBundleDisplayName`（默认「资金台账」） |
| 版本号 | `project.yml` → `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` |
| 图标 | 替换 `Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png`（1024×1024，不能带透明通道） |

改完重新构建即可。Bundle ID 换了之后，手机上会当成另一个 App 安装，旧的那个不会自动覆盖。

## 常见问题

**编译报 `Signing for "LedgerApp" requires a development team`**
工程里已经全局关掉了签名（`CODE_SIGNING_ALLOWED=NO`）。如果 Xcode GUI 里手动改了签名设置，改回 Manual 或直接用命令行构建。

**装上后白屏 / 一直转圈**
九成是地址不通。先在手机浏览器打开同一个地址，能打开说明地址对；打不开就是防火墙（Windows 上要允许 Node 的 3000 端口入站）或不在同一网段。

**摇一摇没反应**
模拟器不支持摇一摇。真机上要在 WebView 区域摇，且加载失败页出现时摇不摇都无所谓——那页本身有「修改服务器地址」按钮。

**ipa 拖进 Sideloadly 报 `Unable to determine the bundle identifier`**
多半是 zip 结构错了。检查 ipa 里是不是 `Payload/LedgerApp.app`，而不是多套了一层目录。
