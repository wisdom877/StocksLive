# 变更记录

格式：Keep a Changelog 精简版。版本号唯一真源为 `stock-site/VERSION`，一次上线 PATCH +1，不跳号。
本记录从 0.0.1 基线起始；此前按 v36/v44/build 22 编号的历史版本不再追溯补录。

## [仓库同步] 2026-12-24

签发：02-版本与发布（线上存量回灌 GitHub）。

### Changed

- 12-06 之后的前端/后端改动一直只在服务器 `/www/wwwroot/stock-site` 上直接改，GitHub `main` 停在 `65c13a0`。本次按线上实测快照回灌：`2ee1a1d` 后端 40+ 模块 + 新增 `webcore/jobhealth/leader/store_alerts/store_digest/store_flags/routers`，`ffdd381` 前端静态层，`adacf9d` 公司概况，`ab51678` 安卓手工打包工程 `web/android/`。
- 线上 `VERSION` 现为 `0.0.12-h12`，仓库根 `VERSION` 仍是 `0.0.11`：CI（`ipa.yml`）只接受 `x.y.z`，带 `-hN` 后缀会直接校验失败，故本轮**未改**仓库 VERSION，待裁定后再统一。
- 安卓 `web/android/build_apk.sh` 的签名口令改为外部注入（`$KSPASS` 或 `android/.kspass`），keystore 与 apk/ipa 产物一律不入库。

### Notes

- 仓库同时存在两条安卓路径：`web/android/`（服务器手工 `build_apk.sh` 线）与 `android-native/`（CI `android.yml` 线），保留哪条待定。

## [0.0.11·b3] 2026-12-06

签发：02-版本与发布（版本号裁定与流水线收口）。

### Changed

- 版本号裁定：本地 `stock-site/VERSION` 曾被改成 0.0.13（无提交、无产物支撑，属跳号），按「一次上线 PATCH+1，不跳号」撤回，三处真源统一为 0.0.11；**下一版定 0.0.12，0.0.13 作废**。
- 三端一条流水线 `release.yml`：一次 dispatch 出 iPhone / HD / Android 同号包并汇总成一个 tar。
- 版本面板按端推包：安卓取 `release.android`（含自身 version/build），iOS 取 `release.ipa`。
- `ipa.yml` / `android.yml` 去掉 `push:[main]` 触发，只保留手动 dispatch；推代码不再白烧 macOS 构建，也不会顶掉手动 run。
- 安卓壳：点击「提醒」不再静默进队列，明确提示「安卓版暂不支持后台提醒」。
- 发布链路改走 `deploy` 最小权限账号（ACL 只写 stock-site + sudo 白名单仅重启单条 + 私钥 `from=` 限制），日常发布不再使用 root。

## [0.0.10·b3] 2026-12-04

签发：总裁「CarPlay 不需要，全部删掉」「推送部署上线」；项目经理施工。

### Changed

- 全量移除 CarPlay：原生侧 12-02 已由 808420b 剔净（`App/CarPlay`、桥引用、Bonjour/本地网络/麦克风/定位、wifi-info entitlement、出包身份注入），本次清网页与文档残留。

### Removed

- 待机页第 7 页（CarPlay 原生画面宿主、`Hello` 长按入口、HD 心率底栏），页数 7 → 6。
- carplay 状态机与桥 `sbCp*` / `sbCarPlay*` / `window.wkCarPlayState`（约 1.5k 行），以及 `__sbSolo` 车机专用档。
- 设置面板车机项（Wi-Fi 凭据、分辨率/帧率/编码/音频、连接信息卡），收拢为「常亮与省电 / 自动锁屏」。
- 样式三份共 111 条 carplay 规则；README 与 `docs/DEPLOYMENT.md` 的 CarPlay 章节与 MFi Secret 注入流程；`.gitignore` 的 Identity 例外。

### Not included

- 不改后端；Swift 仅删 `MusicNow` 的 `carAudio` 虚拟路由兜底分支，未出 ipa。静态部署即生效，旧包可继续使用。

## [0.0.10·b2] 2026-12-04（并入 02 当日统一号）

签发：总裁「行情/新闻页隐藏后，记录页、分析页、批注页的空态还在提示大盘异动、新闻总结划词，既然不涉及就不该提示」；16-数据与洞察 施工。版本号按 02 口径并入今日 0.0.10（b2），不另起新号。

### Changed（并入 0.0.10·b2）

- 更多面板「账号」行按角色分流：主人仍是「owner · 主人 · 管理账号」，点开账号管理；普通成员改为只读「<用户名> · 本账号」，不可点、无「切换账号」引导，避免误触跳去管理别人。

### Fixed

- 记录页/分析页空态：`quotes` 关时不再提「大盘与持仓没到异动线（指数 1.5%、个股/ETF 2.5%）收盘 15:10 复盘」，改为「这个账号没开行情页，自动记录（异动与收盘复盘）不会产生；手写记录照常可用」；权限开时文案不变。
- 批注页空态：`news` 关时不再提「在新闻总结里选中文字，点标红/下划线/批注」，改为「这个账号没开新闻页，划词批注不会产生；可在「记录」里手写一条」。
- 文案只读 `window.__perms`，不改接口、不改数据结构，权限开关切换后重新拉取即生效。

## [0.0.12] 2026-12-04

签发：总裁「DeepSeek Key 不该全站共用一个，每人花自己额度；没配就走固定脚本提关键字」；16-数据与洞察 施工。

### Added

- 每账号独立 DeepSeek Key：新表 `ai_keys(uid,key,model,updated_at)`，`GET /ai/config` 只返回本账号的 `已配/掩码/模型`，`POST /ai/config` 只写本账号，`clear` 清本账号。
- 老库迁移：启动时把原来 `data/ai.json` 的公共 Key 只划给主人一次，之后不再当全员共享。
- 没配 Key 的兜底（不联网、不花钱）：`/ai/note` 走本地规则整理（`#标签`、已有常用标签、持仓/关注名 → 标签；「明天/复盘/做完」→ 阶段；正文原样；提醒句进 memo）；`/work/ai-filter` 走规则拆 `weeks/metric/q`；`/ai/exec`（AI 改库）明确提示需自己的 Key，手动编辑不受影响。
- 面板显示归属：更多面板副标题「DeepSeek · 本账号 …」/「未配 · 走本地规则」；AI 面板顶部写明「这个 Key 只属于当前账号」；账号详情增「AI 助手 已配/未配」。

### Fixed

- AI 面板在未配 Key 时仍去查余额、显示「查询失败」，改为直接显示「未配 Key」。

### Not included

- 不涉及 Swift 壳，未出 ipa；三端共用远端 static，部署即生效。
## [0.0.11] 2026-12-04

### Native apps

- HD target now launches the shared SwiftUI native app instead of `WKWebView`; it compiles the same Native feature sources as iPhone.
- iPad uses the system adaptable tab/sidebar navigation for Market, Work, and News; iPhone keeps the three-tab system navigation.
- Native notification taps route through `AlarmRouter` without relying on a web view.
- Added native focus mode creation, editing, running, step progression, and deletion backed by the existing focus APIs.
- Added native shift type and roster management, date overrides, and API-backed save/delete flows.
- Both device families now use SwiftUI's platform-adaptive `Tab` navigation; the iPad uses the system adaptable tab/sidebar style.
- Notes now support native create/edit/delete and AI-assisted extraction of content, tags, stock association, stage, and memo.
- Added native tag/industry browsing with per-stock pin and hide controls.
- Added grouped global search across stocks, news, notes, and news annotations.
- Added company profile, fund flow, and estimated chip distribution to the native stock detail flow.

签发：总裁「管理面板太窄，要按账号开关行情页/新闻页；别让停用功能把表关联弄断；三端面板重做润色」；16-数据与洞察 施工。

### Added

- 页面级权限：`users` 表新增 `perm_quotes`、`perm_news`（默认 1，老库启动时 `ALTER TABLE` 自动补列），主人恒全开且不可关。
- 接口：`/me`、登录、`/boot` 均返回 `perms`；`PATCH /users/{uid}` 支持 `{"perm":"quotes","value":0}`（也接 `perm_quotes`/`perm_news`）。
- 中间件路径守卫：行情类前缀（quotes/board/market/quote/kline/rank/heat/trend/global-markets/dashboard/watch/price-alerts/chip/fundflow/profile/etf/fund/funds/keylevels）与新闻类（/news、/feed、/hot、/live-news、/etf/news）在权限关时对该账号返回 403 `{"code":"perm_x"}`。`/boot`、`/stocks`、`/tags`、`/search`、`/calendar`、`/work/*`、`/notes` 等共用输入**故意不拦**，避免工作页与日历被连带卡死。
- 账号面板重做：列表（首字母头像 + 名字 + 权限副行 + ›）→ 详情（行情/新闻两枚 iOS 开关、停用/启用、两段式删除、返回列表）。
- 权限联动：关行情则隐藏行情页签并把当前视图切到「工作」；关新闻隐藏新闻页签与资讯弹层；更多面板里依赖行情的三条功能（提醒中心、数据健康、K线自检）同步隐藏。

### Fixed

- 「点击删除无效」在 0.0.10 已修；本轮补两处：开关改完副行文案不刷新、`/me` 无 `perms` 时回填误判。

### Not included

- Swift 壳未改，未出 ipa；三端共用远端 static，部署即生效。
- 字段级权限（如只看某只票）、`news_hidden`、通知 per-uid 仍归后续版本。

## [0.0.10] 2026-12-04

签发：总裁「点击删除无效…三个终端全面排查」；16-数据与洞察 修复与上线。

### Fixed

- 账号管理面板「删除」点了没反应：确认用的是原生 `confirm()`，App 内置 WKWebView 未实现 `WKUIDelegate` 的 JS 确认面板，`confirm()` 直接返回 false，删除被静默中止。改走本工程既有的两段式按钮确认 `armAsk()`，四个终端行为一致。
- 新建账号依赖 HTML5 校验气泡（App 内同样被拦），改为页面内自校验并给出文字提示（账号 2-24 位、密码至少 8 位）。

### Added

- 账号管理面板补 `.acc-btn` / `.acc-row` 样式与 `.acc-btn.armed` 确认态配色，手机包、HD 包、网页版一致。

### Not included

- 不涉及 Swift 壳改动，未出 ipa；三端加载同一份远端静态资源，部署即生效。

## [0.0.9] 2026-12-04

签发：总裁「继续做直至输出成品」；16-数据与洞察 施工与上线。

### Added

- 前端多用户可用性：登录页「账号」输入框（主人留空即旧入口）、更多面板「账号」行、账号管理面板（列账号/新建/停用/启用/删除）。
- `GET /api/v1/me`：返回 uid、账号名、角色、是否需要改密、是否主人。
- `PATCH /api/v1/users/{uid}`（启用/停用，停用即吊销该账号会话，禁止停用主人）、`DELETE /api/v1/users/{uid}`（只删身份与会话，个人数据留库，禁止删主人）。
- `POST /api/v1/password` 支持普通账号自助改密：校验原密码后吊销旧会话并重发。

### Fixed

- 普通账号无改密入口、无法自助换掉初始口令（此前只认 owner 口令）。

### Not included

- 按用户隐藏已删资讯（`news_hidden`）、通知设备 per-uid 归 0.1.0（M2.5）。
- 纯前端 + Python 改动，不涉及 Swift 壳，未出 ipa。

## [0.0.8] 2026-12-04

签发：总裁「继续排查 bug 并部署上线」授权；16-数据与洞察 施工与上线。

### Added

- 多用户身份层 `web/authmu.py`：PBKDF2-200k 口令、会话表、失败锁定与审计，`/api/v1/users*` 管理接口。
- 23 张私有表按 `user_id` 隔离 + 迁移脚本 `web/scripts/migrate_multiuser.py`（幂等、自动备份、逐表哈希校验、外键检查）。
- 私有表 `news_read`：新闻已读状态按用户存，迁移时回填旧 `news.read_at` 给 owner。

### Fixed

- 迁移重建表复制语句硬编码 `1`，导致 owner 数据丢归属（改 `'u0001'` 并加硬校验）。
- 收藏/已读存在公共表 `news.saved` / `news.read_at`，账号之间互相污染；收藏收敛到本人 notes，已读收敛到 `news_read`。
- 越权删除笔记返回成功：改为未命中本人行即 404。
- `shift_overrides` 主键补 `user_id`，避免两账号同一天互相覆盖；空账户 `/boot`、`/board` 的 KeyError 500。

### Not included

- 前端切号 UI、通知设备 per-uid 归 0.0.9（M2.5）。
- 后端改动，不涉及 Swift 壳，未出 ipa。

## [0.0.7-b4] 2026-12-02

签发：总裁 2026-12-02 00:23 会话令「直接推 b4，简化流程一步上线」；02-版本与发布执行；04 先以 `5c0780a` 将 CarPlay 全部回退到 `0.0.7-b1` 封版状态。

### Changed

- 撤销 `ba1513a/2f7a597/6265176/ccfe440/7d2322a/bd554b8/10f4511/5d4d17d` 涉 CarPlay 部分：`CarPlayCoordinator.swift`、`CarPlayReceiver.swift`、`SameDeviceProbe.swift`、`web/static/app-standby.js` 回到 b1。
- `app-standby.js` 同步回 b1：237583B、md5 `fc0b773c3123b1e20f8d48f3ddf94c7b`，线上已生效。
- 双端包：iPhone 1014606B、iPad 916809B；build 4，commit `5c0780a`；`release.json` published `2026-12-02 00:25`。
- `project.yml` 三 target 构建号补写 `4`（本提交，`[skip ci]`，不再触发构建）。

### Not included

- `app-work.js` 线上仍为 `142c1f87`，与 main 的 `6f9c236` 脱钩，`gate_check` 仍 FAIL 1 件；b4 未覆盖。
- 真机复测未完成；b4 为回滚版，不是 CarPlay 修复版。

## [0.0.7-b3] 2026-12-02

签发：总裁 2026-12-02 00:07 会话令「紧急发了 b3 建好了，发到双端上线」；02-版本与发布执行；04 修复集 `961b7ff`。b3 已于同日 00:23 由 b4 全量回退，保留记录。

### Changed

- 撤销 b2 的 `127.0.0.1` 回环回落：真机实测系统不连 `127.0.0.1:7000`，本机模式恢复必须真实局域网地址。
- 本机模式默认提示写明需先连 Wi‑Fi；按下 10 秒未起画面即判定无地址并停重试；判定无地址后压住壳补推的 idle/starting。
- 停止无限重建风暴：壳侧应答补发节流 12 秒、等待判死 3→8 秒；网页撤掉 10 秒硬停、加打转保护。
- 加三项定位日志：0x4301 下发内容、0x4300 传输组原文、AirPlay TXT 全文、入站连接。
- 双端包：iPhone 1016465B、iPad 918449B；b3 于 `2026-12-02 00:09` 发布，`release.json` 切 build 3。

### Not included

- 线上 `app-work.js` 仍为 `142c1f87`，与 main 的 `6f9c236` 脱钩，`gate_check` 仍 FAIL 1 件；b3 只发 IPA，未部署 static。
- 真机复测未完成；b3 的 CarPlay 改动随后被 b4 全量回退。

## [0.0.7-b2] 2026-12-01

签发：总裁 2026-12-01 19:04 会话令「出包b2」；02-版本与发布执行；`VERSION` 保持 `0.0.7`，今日第二包构建号为 `2`。

### Changed

- 并入 07 `b18b693`（`fix/07-contract-root`）：AI 面板「充值 / 生成 Key」外链白屏时，面板内直接给提示与「复制链接 / 知道了」，不再让人对着黑屏。
- 并入 04 `2f7a597`（`fix/04-carplay-hello-hint`，含 `ba1513a`）：本机同机模式取不到 Wi-Fi 局域网地址时回落 `127.0.0.1`，不再把「手机此刻没连 Wi-Fi」当硬失败；失败原因在 failed 后的 idle 也常驻，无 Wi-Fi 不空转重试，失败不切车机 chrome，Hello 长按只绑一次。
- `project.yml` 三 target 构建号对齐 `2`。

### Not included

- 线上 `app-work.js` 仍有晚于 main 的提醒兜底改动未入 git；本轮只出 IPA，不部署 static，避免覆盖线上。
- 12 席真机复测、CarPlay 实车五项仍待验证。

## [0.0.7-b1] 2026-12-01

签发：总裁 2026-12-01 07:30 会话令「你来全权处理然后打包发版 0.0.7-b1」（承接「发今天第一版包」与「发今日首件构建」），02-版本与发布执行；`VERSION` 保持 `0.0.7`，今日首包构建号为 `1`。04 分支的 `b99` 只作 CI 验证件，不记签发号。

### Changed

- 并入 04 `ba81f84`：`CarPlayCoordinator` 的启动/保活/发现/守护/停止、`CarPlayLog.upload`、`WebViewController` 保活与待机播放全部回主线程；`CarPlayAudio` 拒绝日志改取 `wire.count`，修 main 的 `cannot find 'payload'` 编译失败。
- 并入 03 `af0cca6`：首屏基线每次追加 `tools/perf_history.jsonl`，输出与上一班 delta，可用 `--no-history` 关闭。
- 并入 07 `f509e9f`：到点提醒只在收铃卡上屏时起铃，被弹层挡住的提醒不再永久沉默；`contract_check` 修根定位、补 delete/patch/put 枚举与 smoke 5xx 连测。
- 并入 10 `742eeed`：待机心率扫描按页开关，非心率页停扫、切回再开，已连设备不断。
- `.github/workflows/ipa.yml` 支持 `workflow_dispatch` 显式 `build_number`，普通 push 仍用运行号；`project.yml` 三 target 构建号对齐 `1`；`docs/RELEASE-NAMING.md` 同步构建号口径。

### Not included

- D00 市场页指数失真按既有令不修；12 席真机复测、CarPlay 实车五项仍待验证。

## [0.0.7-b7] 2026-11-29

签发：02 按总裁 16:45 会话令“检查后重构建出包”定号 b7。收 b6 后 3 笔已并 main 的 CarPlay 音频与断线守护改动（3ec2be4..00ecd5c，4 文件 +132/−8），构建号 83。

### Changed

- `App/CarPlay/Receiver/CarPlayAudio.swift`：修 AAC 解码 -50（包描述符变长帧与 primeMethod），按采样率/声道生成 ASC，失败日志补 domain/code。
- `App/CarPlay/CarPlayCoordinator.swift`、`PeerDiscovery.swift`：新增断线常驻守护，非待机页/后台/冷启动都能自己连回 iPad；意图与目标地址落盘；守护自检回主线程，重连中不启守护。

### Not included

- 线上 static 与 main 快照仍有差异，IPA 不含 web；D00 按令未修；12 席真机未复测。

## [0.0.7-b6] 2026-11-29

签发：02 按总裁 16:05 会话令“梳理后发新包”定号 b6。收 b5 后 29 笔已并 main 的 CarPlay 重连/接收端/网页同步改动（caa31aa..84b6d1a，11 文件 +832/−131），构建号 79；并修 `CarPlayReceiver.swift:144` 的 `sorted` 编译错误（显式 `sorted(by:)` 与 UUID 参数类型）。

### Changed

- `App/CarPlay/CarPlayCoordinator.swift`、`PeerDiscovery.swift`、`RemoteStatus.swift`：重连主权收回壳；心跳 0.8 秒、发现双广播、后台不拆会话、回前台补发、触控槽不复用。
- `App/CarPlay/Receiver/CarPlayReceiver.swift`、`CarPlayControls.swift`、`CarPlayMediaSession.swift`：满额踢无事件/最旧连接，触控投活会话，后台不因控制连接断开重启接收端。
- `web/static/app-standby.js`、`style.css`、`style-hd.css`：待机重连/弹层让位/提醒卡/亮屏补挂同步；`tools/contract_check.py` 新增只读契约抽检。
- 修 b77 CI 编译失败：`connections.keys.sorted(by:)` 显式类型，避免 Swift 选到 `sorted(using:)`。

### Not included

- 线上 static 8 个文件与 main 快照不一致（线上有后续部署），IPA 不含 web 资源，不随包；D00 按令未修；12 席真机未复测。

## [0.0.7-b5] 2026-11-29

签发：02 按总裁 13:30 会话令定号 b5。收 b4 后 9 笔已并 main 改动（a1b337e..3e3e47a，Swift 3 文件 + 前端 3 文件），构建号 48；并修 3e3e47a CI 的 `WebViewController.swift:356` 编译错误（delegate 参数遮蔽属性，去掉多余 `?.`）。

### Changed

- `App/BootSplashView.swift`：失败态标题/正文不再叠字；回前台封面在失活前上屏、失活时连网页内容一起藏，回前台第一帧就是 Wisdom。
- `App/WebViewController.swift`：配合失活藏内容；修 `webView` 参数遮蔽导致的编译错误。
- `App/CarPlay/CarPlayCoordinator.swift`：远程心跳丢失恢复不再挡后台，锁屏/切走后壳自行重连。
- `web/static/app-standby.js`、`style.css`、`style-hd.css`：CarPlay 后台 15 秒重连、HD 底栏 v50、心率条幂等收回、设置页保存即回 Hello；线上已部署，随包不生效。

### Not included

- D00 市场页指数失真按总裁令不修；12 席真机 6 项待 b5 复测。

## [0.0.7-b4] 2026-11-29

签发：总裁 12:12 授权发 b4。承接 b3 后再入 main 的失败态改造（4105df8，2 文件 +97/−61），构建号 38。

### Changed

- `App/BootSplashView.swift`：断网/启动失败不再浮独立卡片，失败说明直接并入启动层，Wisdom 标下用人话提示。
- `App/WebViewController.swift`：移除旧的失败浮层调用，统一由启动层承载失败态。
- `App/CarPlay/README.md`：补投 iPad 地址自动发现做法与五步验收（文档，不随包生效）。

### Not included

- D00 市场页指数失真仍按总裁令不修；12 席真机 6 项待 b4 复测。

## [0.0.7-b3] 2026-11-29

签发：总裁 2026-11-29 11:47 令「所有代码归纳后发 B3」。本包收 11 席启动层与 04 席 CarPlay 本机/投 iPad 全部已并 main 改动（c42e1a1..3965bf7，5 文件 +444/−32），构建号 35。

### Changed

- `App/BootSplashView.swift`：切后台预置启动层，回前台不再先闪内容；断网错误页并入启动层，不再另起白底页与两段动画。
- `App/CarPlay/PeerDiscovery.swift`（新增）：iPad 应答局域网询问并回真实 ip:port，iPhone 自动填地址、waiting 超时自愈重启。
- `App/CarPlay/CarPlayCoordinator.swift`、`App/WebViewController.swift`：长按 0.9 秒触发、提示「已触发·正在连接」、缺 SSID 用占位名 CarPlay、保存即开跑、退出待机先收原生画面。
- `web/static/app-standby.js`：本机/投 iPad 长按链路与自动发现同步；`index.html` 缓存键更新为 `170700f5c9`。

### Not included

- D00 市场页指数失真按总裁 11:47 令不修、不阻断本包；12 席真机 6 项仍待复测。

## [0.0.7-b2] 2026-11-29

签发：总裁 2026-11-29 10:30 授权发今日第二包 0.0.7-b2（构建号 20）。本包为纯前端增量：03 席待机心率慢拍改为按需自排队（无样本/待机关时 60 秒且不重绘，`app-standby.js` 线上 `2266496ba1`），线上 `index.html` 缓存键同步；不含 Swift 改动，壳与 b1 相同。

### Changed

- `web/static/app-standby.js`：心率慢拍从死 15 秒改为按需自排队，无样本或待机关闭时 60 秒且不重绘（提交 5e09b80）。
- `web/static/index.html`：`app-standby.js?v` 更新为 `2266496ba1`，与线上快照一致。

### Not included

- 登录态、行情、待机断连、CarPlay、通知、三尺寸六项真机冒烟尚未完成，按总裁令先发、后补验收。

## [0.0.7] 2026-11-29

签发：总裁 2026-11-29 09:20 授权发 0.0.7 双端包，**已签发**（D12 结案；0.0.6 停发，b14 降过程包）。四项全在 `App/CarPlay/CarPlayCoordinator.swift`，解决 iPhone 进后台后两端看门狗互拆造成的频繁断连（2026-11-29 00:39–00:49 日志实录：4 轮重建、每轮活不过 11 秒、周期 60–90 秒）。

### Changed

- 后台不当判官：`scheduleRemoteLostRecovery()` 加 `!isBackground` 早退——后台收不到 UDP 心跳是 iOS 冻结接收的正常现象，不再据此拆会话；`didEnterForeground` 里对 `lost` 重新判一次。
- 拆之前分级：`checkVideoHealth()` 控制连接还在时先 `requestKeyFrame` 并把阈值从 8 秒拉到 30 秒；控制连接也断了才按 8 秒拆。
- 重建冷却：iPhone 端 60 秒内最多重建 1 次（`lastRemoteLostAt`），防两端对拆。
- 停接收端保活：`syncCarPlayKeepAlive()` 不再覆盖 `.receiver`，iPad 侧不再挂 `.playback` 静音循环抢 `.playAndRecord`，消掉每轮 3 条 `OSStatus -50`（台账问问题表第 28 行 A 方案）。

### Not included

- 出包：按总裁指示留最后一步，交 02；`project.yml` 实读 `0.0.5`/`b5`（非 0.0.6/b6，01:56 已勘正），出包时按裁定号对齐。
- 前端改动不在本段：`app-standby.js` 线上在 00:39 已到 `e64e32fa`（非 `e1368e0f`），01:56 后又被本席改到 `607f1b7b5b`（连接卡单按钮），属另行部署、不占版本号。

## [0.0.6] 2026-11-28

签发：项目负责人（01 第 134 行，20:51）。本版六项：① 界面体验席的 HD 背板与缓存键（`style-hd.css` 去背板、`index.html` 缓存键改内容摘要，均已于 20:01/20:12 在 0.0.5 号下上线，本版补号）；② CarPlay 席二轮提速前端 `app-standby.js`（`0db89ac1`，节拍 15→4 秒、等待态 15 秒兜底、退避 3–10/20/60 秒、握手 22→15 秒）；③ CarPlay 席 Swift 二轮提速（`RemoteStatus.swift` lost 12→5 秒、`CarPlayCoordinator.swift` 看门狗/宽限/探针/recover）与 19:55 的 7 项日志字段清单；④ `tools/deploy2.py` static 部署时按 md5 前 10 位自动改写 `index.html` 三处 `css?v=`（默认 dry-run、只改 `?v=` 值、改后回读、副本先演练）；⑤ `project.yml` 三 target 对齐 0.0.6 / b6；⑥ CarPlay 席 20:50 后台自检自连 5 处（`didEnterBackground`、`syncCarPlayKeepAlive`、`onVideo`、`checkVideoHealth`、`didEnterForeground`）。

### Changed

- `static/app-standby.js`：二轮提速前端上线（md5 `0db89ac1`）。
- `static/index.html`：三处 `css?v=` 改为内容 md5 前 10 位（`style.css?v=472f323721`、`glass.css?v=8251065301`、`style-hd.css?v=708645e7a3`），以后由 `deploy2.py` 自动维护。
- `tools/deploy2.py`：新增 `css?v=` 自动改写与回读校验、`--apply` 开关、副本演练。

### Not included

- 音频 `OSStatus -50` 修复与 iPad 后台保活音频共存评估：等动效与待机席结论，若判抢断则 ⑥ 单独剔除。
- 壳侧待机亮度 28%→12%：随 0.0.6 壳一起编入，但属 0.0.4 批次遗留，单独记在此处。

## [0.0.5] 2026-11-28

签发：项目负责人。本版为「先上线、后补号」：下列改动已于 17:43–18:21 期间上线运行，此前挂在 0.0.3 号下，现确认为 0.0.5，用于消除「0.0.3 号挂 0.0.4 内容」的错配。0.0.4 号保持空置。

### Changed

- `static/style.css`、`static/glass.css`、`static/app-chart.js`、`static/app-base.js`：待机预模糊小图、静态帧、待机 `standby/pack` 合并、主站轮询降频等性能与能耗整改。
- `stock-site/app.py`：`/api/v1/standby/pack` 与 `standby/cal` 合并、服务端月历。

### Packaging

- 包已按 0.0.5 重出（b5，双端未签名，2026-11-28 19:41 CI 成功；包内不含前端资源，壳是纯 WebView、页面全取线上，前端版本跟随线上不随包走）：`黄杨科技-0.0.5-b5.ipa` 972,590 B / `黄杨科技-HD-0.0.5-b5.ipa` 874,744 B，sha256 存档在 `_archive/ipa/v51/SHA256SUMS`，已发布并在版本页可下载。

### Not included

- 壳侧待机亮度 28%→12%、自动锁屏档：源码未提交到仓库，本版不含。
- 说明（事后订正，2026-11-28 20:52）：本版 `deploy2 all` 是全量 static，04 席 18:55 落码的 `app-standby.js`（线上 md5 `23fd5447`）已随本版上线，也在 0.0.5·b5 包内；「不夹带 04 改动」对本版不成立，该改动按 0.0.5 名下内容记账，待下一个签发号补签流程。

## [0.0.4] 空置

该编号未签发：性能整改内容先上线后补号，编号由负责人裁定空置不占。内容留档见 `docs/history/0.0.4-未签发-性能整改.md`。

## [0.0.3] 2026-11-28

### Added

- 「更多 → 版本」新增安装包下载：按设备自动取 iPhone 包或 iPad 包，点击后交给系统 Safari 下载，自签安装，应用内不再需要另找链接。
- 后端新增 `GET /api/v1/release`（登录态，返回版本、双端 ipa 的大小、sha256、发布时间与下载路径）与 `GET /dl/<token>/<file>`（令牌 + 文件名双校验，令牌每版轮换）。
- `tools/publish_ipa.py`：一条命令上传两个 ipa 并回读校验，写 `data/release.json`，旧版本文件保留可回滚。

### Changed

- GitHub Actions 历史全部清空（135 次运行、138 个制品），旧工作流 `build-ipa.yml` 删除，重建为 `.github/workflows/ipa.yml`，运行号从 #1 重新开始。
- 打包脚本改为读仓库根 `VERSION` 注入 `CFBundleShortVersionString`，`CURRENT_PROJECT_VERSION` 取运行号；产物命名 `StocksLive-<ver>-b<run>.ipa`，不再出现 `-unsigned` 这类无版本名。
- 新增 `tools/make_manifest.py`，每次构建产出 `release-manifest.json`（版本、构建号、提交号、双端 sha256）。
- 包名由「黄杨 / 黄杨 HD」对齐为「黄杨工作台 / 黄杨工作台 HD」。
- `tools/publish_ipa.py` 支持 `--manifest`：发布前用清单核对大小与 sha256，不一致直接拒绝。

### Note

- 纯前端 + 后端 + CI 配置，无 Swift 代码改动。
- ipa 落在 `data/release/`，不进 `static/`（那里无需登录即可下载）。
- 首个包：0.0.3 / b2 / 提交 7a4e89f，iPhone 与 iPad 各一份。

## [0.0.2] 2026-11-28

### Added

- 日志总目录 `/www/wwwroot/stock-site/logs`：`app` / `jobs` / `tts` / `carplay` / `http` / `archive` 六个分区，四个 systemd 单元用 drop-in 改输出，旧路径留软链兼容，统一按天轮转保留 14 天。
- `logs/carplay/` 车机侧诊断目录，随附接收接口 `POST /api/v1/diag/carplay`（500 行 / 每行 500 字上限，凭证入库前抹掉，14 天轮转）。
- `/api/v1/health` 返回 `ver` 字段，读 `stock-site/VERSION`，线上可回读当前版本。
- 「更多 → 最近错误」改为累计异常次数 `errlog_total`，不再受 20 行环形缓冲限制。

### Changed

- `native/repo/project.yml` 三个 target 的 `MARKETING_VERSION` 由 1.0.0 对齐到 0.0.2，`CURRENT_PROJECT_VERSION` 1 → 2。
- `tools/stock-site-logrotate` 换成覆盖 `logs/` 全局的新规则；`deploy2.py` 的启动日志提示与 `VERSION` 上传一并跟进（不改闸门逻辑）。

### Fixed

- 0.0.1 遗留：`/api/v1/health` 无 `ver` 字段、`project.yml` 版本号未对齐，本版补齐。
- 0.0.1 的 `VERSION` 只存在本地，服务器缺失；本版随后端一起上线。

### Note

- 纯前端 + 后端接口，未出包；CarPlay 侧 `CarPlayLog` 源码已提交，等多端构建编译验证。
- journald 占用未动（服务器上还有其他项目，按用户要求不碰）。

## [0.0.1] 2026-11-28

### Added

- 建立版本号单一真源 `stock-site/VERSION`，起始值 0.0.1。
- 建立本变更记录，此后每次发布必须同步追加。

### Note

- 基线版本，不含业务代码变更。
- `/api/v1/health` 尚未返回 `ver` 字段，待接口服务管理员补入后再具备线上版本回读能力。
- `native/repo/project.yml` 的 `MARKETING_VERSION` 待多端构建管理员对齐 0.0.1；`CURRENT_PROJECT_VERSION` 保持独立递增。
