# Wisdom

个人工作台应用 **Wisdom**：行情 / 工作 / 新闻 / 记录 / 待机，一套服务端数据，多个客户端入口。

> 仓库名仍为 `StocksLive`（历史名称，不改名以免断开已有链接与构建配置）；应用对外名称为 **Wisdom**。iOS 工程名、Bundle ID（`top.wisdomhqq.stocks` / 小组件扩展 `top.wisdomhqq.stocks.DndLiveWidget`）保持不变。

## 架构总览

```
┌──────────────────────────── iOS App（Wisdom）────────────────────────────┐
│  Web 壳模式（默认入口）        原生模式（设置中可切换）      9 个小组件    │
│  App/ WKWebView 承载网页       NativeApp/ SwiftUI 一比一    Widget/      │
│  + 平台能力桥接                复刻 Web 版页面与功能        + Live       │
│                                                            Activity     │
└──────────────┬──────────────────────┬──────────────────────┬────────────┘
               │ HTTPS                │ /api/v1              │ /api/v1/widget/*
               ▼                      ▼                      ▼
┌──────────────────── 服务器 stock-site（本仓库 web/）────────────────────┐
│  FastAPI（web/app.py）+ 原生 JS/CSS 前端（web/static/，无构建步骤）       │
│  生产环境由 nginx 反代 /stocks/，对外 https://api.wisdomhqq.top/stocks/  │
└──────────────────────────────────────────────────────────────────────────┘
               ▲
               │ 同一套 Web 前端
        Android 壳（android-native/、web/android/）
```

- **Web 壳模式（默认）**：`App/WebViewController.swift` 加载 `https://api.wisdomhqq.top/stocks/`，原生侧提供健康、专注、通知、音乐、待机、Live Activity 等平台能力桥接。改网页即可更新 App 内页面，无需出包。
- **原生模式**：`NativeApp/` 为 SwiftUI 实现，按 Web 版逐文件一比一复刻（对照关系见 [`docs/原生改造文件对照清单.md`](docs/原生改造文件对照清单.md)），通过 `/api/v1` 接口取数。默认关闭，在 App 设置中切换（`native.enabled`）。
- **小组件（9 个）**：安排、专注、班表、今日一屏、专注倒计时（锁屏）、下一件事、行情速览、AI 快捷、本周班表；另有专注 Live Activity（锁屏卡片 + 灵动岛）。数据来自服务器 `/api/v1/widget/work`、`/api/v1/widget/market`，凭据经共享钥匙串同步，无需配对码。
- **服务器 stock-site**：即本仓库 `web/`，部署在腾讯云服务器，iOS / Android / 浏览器共用同一套数据与页面。

## 目录导览

```
.
├── App/                  # iOS Web 壳：WebViewController、平台能力（健康/专注/推送/音乐/待机等）
├── NativeApp/            # iOS 原生模式（SwiftUI）
│   ├── Core/             #   APIClient、DesignSystem 等基础层
│   ├── Features/         #   Market / Work / News / Notes / Search / Settings / Standby
│   └── RootView.swift    #   原生根视图（顶栏 + 底栏胶囊）
├── Widget/               # 9 个小组件 + Live Activity（DndLiveWidget / WorkWidgets / ExtraWidgets）
├── Shared/               # App 与小组件共享：WidgetWorkAPI、WidgetSnapshot、Activity 属性
├── web/                  # 服务器 stock-site：FastAPI 后端 + Web 前端
│   ├── app.py            #   后端主入口（路由拆分见 routers/）
│   ├── static/           #   无构建步骤的 JS / CSS / 图片（app-*.js 分区加载）
│   ├── scripts/  tests/  #   数据任务脚本与测试
│   ├── android/          #   Android 手工打包壳
│   └── docs/             #   Web 侧设计/评审笔记
├── android-native/       # Android 原生壳（WebView 承载同一套前端，无 Gradle）
├── tools/                # 部署（deploy2.py）、页面走查、性能基线、APNs 等运维脚本
├── docs/                 # 项目文档，索引见 docs/README.md
├── project.yml           # XcodeGen 工程定义（App + 小组件扩展两个 target）
├── build-ipa.sh          # 本地一条命令产出未签名 IPA
├── VERSION               # 版本号真源（构建流水线读取校验）
└── .github/workflows/    # GitHub Actions：ipa.yml / android.yml / release.yml
```

## 构建与出包（手动触发）

所有 workflow **均为手动触发**（`workflow_dispatch`），推送代码到 `main` 不会自动构建出包：

| Workflow | 用途 |
|---|---|
| `.github/workflows/ipa.yml` | 只出 iPhone 未签名 IPA |
| `.github/workflows/android.yml` | 只出 Android APK |
| `.github/workflows/release.yml` | 一条流水线出三端包（同版本同构建号） |

在 GitHub 仓库 Actions 页选择对应 workflow → Run workflow，可填 `build_number`（同日首包填 1，留空用运行号）。产物在该次运行的 Artifacts 中下载。IPA 未签名，需用自己的证书 / Sideloadly / AltStore 重签后安装。

本地构建（需 Mac）：

```bash
brew install xcodegen
./build-ipa.sh
# 产物：build/StocksLive-unsigned.ipa
```

出包纪律：能服务器端修复的就不出包；确需出包时先自验、攒批修复后一次构建。

## 本地运行 Web

```bash
cd web
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
STOCK_SITE_PASSWORD='你的本地密码' uvicorn app:app --host 127.0.0.1 --port 8099
```

打开 `http://127.0.0.1:8099/`。首次启动会生成 `web/data/` 下的运行数据与密钥，已被 `.gitignore` 排除，不要提交。生产部署细节（nginx 反代、systemd、备份）见 [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)。

## 部署 Web

部署脚本只上传代码和静态资源，不覆盖线上数据库：

```bash
cp tools/deploy.env.example tools/deploy.env
# 编辑 tools/deploy.env，填入主机、账号等（该文件已被忽略，不要提交）
source tools/deploy.env
python3 tools/deploy2.py check
python3 tools/deploy2.py static   # 仅前端，不重启
python3 tools/deploy2.py backend  # Python + 重启 + 健康检查
```

## 文档

文档索引与分类见 [`docs/README.md`](docs/README.md)：部署手册、上线记录、多用户设计、原生改造对照清单、小组件与推送配置等。早期构建笔记 [`BUILD.md`](BUILD.md) 部分路径已过时，以 `docs/DEPLOYMENT.md` 为准。

## 安全约定

- 不提交：`web/data/` 运行库与密钥、`tools/deploy.env`、签名证书/密钥库、IPA/APK 等构建产物（见 `.gitignore`）。
- 生产密码、App Key 通过环境变量或 GitHub Secrets 注入，不写进代码与文档。
