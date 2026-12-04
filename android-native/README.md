# android-native · 黄杨工作台安卓原生版

真原生 APK：单 Activity + 原生 View 体系，**不含任何 html/js/css，不初始化 WebView**。
与 `App/`（iOS）、`HD/`、`web/`、`stock-site/` 零共享文件；删掉本目录即完全回到现状。

## 构建（无需 Gradle / Android Studio）

```bash
export JAVA_HOME=/home/user/build/jdk-17.0.12+7
export ANDROID_SDK_ROOT=/home/user/build/sdk
./build.sh                 # 产物：build/黄杨科技-Android-0.0.10-b<n>.apk（版本读 stock-site/VERSION）
BUILD_NO=10 ./build.sh     # 换构建号，versionCode 自动 = patch*1000+build
```

链路：`aapt2 compile → aapt2 link → javac → d8 → zip(classes.dex) → zipalign -p 4 → apksigner`。
签名沿用 `keystore/astock.keystore`（口令 `astockjournal`，DN=A Stock Journal），包名 `com.astock.journal`，可与旧壳覆盖安装。

## 自检

```bash
python3 tools/native_isolation_check.py build/<apk>   # 七条门禁 + 令牌一致性（含单测）
python3 tools/make_icons.py                    # 从 iOS 的 icon-1024.png 重生成五档图标 + adaptive 两层
python3 tools/tokens_from_css.py --check       # style.css 令牌是否漂移
javac -d /tmp/rt app/src/main/java/com/yang/workbench/{Rules,ShiftRule}.java \
  tools/test/{RulesTest,ShiftTest}.java && java -cp /tmp/rt RulesTest   # 同分钟合并 9 条
                                         && java -cp /tmp/rt ShiftTest   # 班表轮转 16 条
```

## 七条门禁（任一不过即不出包）

1. 源码无 `WebView` 引用；2. APK 内无 html/js/css；3. 无跨目录引用；4. 包名/版本/签名密钥一致；
5. **APK 自带清单里每个组件解析出的类都存在于 `classes.dex`**（b01 装不上就是这条没查：清单写
`.LoginActivity`、包名 `com.astock.journal`、类在 `com.yang.workbench`，解析出不存在的类 → 点开闪退）；
6. **五档启动图标尺寸正确且非占位图**（b01 的图标是旧壳遗留的 374 字节占位图）；
7. **纯逻辑单测全过**（`RulesTest` 9 条 + `ShiftTest` 16 条，JVM 直跑）。

> 图标唯一来源是 iOS 的 `native/repo/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png`，
> 由 `tools/make_icons.py` 生成；不要手改 `res/mipmap-*`。

## 首次打开

APK 不内嵌任何密钥（生产 `APP_KEY` 与仓库 `stock-site/data/appkey` 不同，内嵌只会永久 401）。
首启页输入你的生产访问密钥（写入 `X-App-Key` 头验 `/api/v1/boot`），或站点登录密码（回落 `POST /api/v1/login`）；
凭据只落在本机 `SharedPreferences`。服务器地址默认 `https://api.wisdomhqq.top/stocks`，可在首启页点底部地址行改。

## 文件

| 文件 | 作用 |
|---|---|
| `Tokens.java` | 深/浅色令牌（圆角 16、间距 12、内边距 16、导航 58、动效 180/240/320） |
| `TokensCss.java` | 由 `tools/tokens_from_css.py` 从 `style.css` 生成的 25 个 `--var` 原值，勿手改 |
| `Ui.java` | 卡片/胶囊/玻璃/涨跌胶囊/文字层级 |
| `Net.java` | HttpURLConnection + `X-App-Key` + `sk` cookie，主线程回调 |
| `Page.java` | 页面基类：标题栏（标题 + ✎记录 + ⋯更多 + 页内动作）+ 内容区 + 加载/错误态 |
| `LoginActivity` | 首启登录 |
| `MainActivity` | 单 Activity 三页 + 玻璃胶囊底栏（行情/工作/新闻），与 iOS 底栏一致 |
| `QuotePage` | 三胶囊 我的持仓/自选/市场；市场内含 行情/板块/分析 + 跨市场 + 排行 |
| `More.java` | 顶栏 ⋯：设置 / 待机 / 刷新缓存 / 退出登录 |
| `NotesActivity` | 顶栏 ✎ 的记录全屏页（宿主 NotesPage） |
| `Crash.java` | 崩溃兜底：写 crash.log + 0.5s 回首页 |
| `WorkPage` + `MonthCal` | 月历选日 → `/work/day`、类型筛选、日程增删改、班次状态与手动调班、专注步骤与计时 |
| `NewsPage` | 今日统计 + 话题筛选 + 盘后报告 + 资讯全文阅读 |
| `NotesPage` | 记录增删改 + 标签 + 关联代码 + 置顶 + 服务端搜索 |
| `SettingsActivity` | 深浅色、服务器地址、通知授权、版本、退出 |
| `Sheet` / `Toastx` | 底部弹层（圆角 24/抓手/限高 62%）、同文案 toast 合并 |
| `DetailActivity` + `KlineView` | 行情/资料/讨论三页签；自绘蜡烛 + MA5/10/20 + VOL + MACD(12,26,9) + 双指缩放 + 长按十字 |
| `StandbyActivity` | 常亮 + 亮度 0.28 + 沉浸 + 双击退出 |
| `Alarm` | AlarmManager 精确闹钟，同分钟合并成一条通知 |
| `Rules.java` / `ShiftRule.java` | 纯规则层（同分钟合并、班表轮转，无 Android 依赖，JVM 单测） |

## 本包覆盖范围（诚实口径）

已通：登录（密钥/密码）→ 行情（我的持仓/自选/市场三胶囊 + 搜索 + 排序 + 排行 + 跨市场）、
个股详情三页签 + K 线（VOL/MACD/缩放）+ 提醒价 + 加备注、
工作（近7天汇总 + 月历 + 类型筛选 + 日程增删改 + 班次轮转与调班 + 专注步骤与计时）、
新闻（话题 + 全文）、记录（顶栏 ✎，增删改 + 标签 + 置顶 + 搜索）、
设置/待机/刷新/退出（顶栏 ⋯）、待机常亮、到点通知同分钟合并、崩溃兜底日志。

未做（完整清单见 `docs/安卓版设计书.md` 附录 E.5）：AI 多轮对话流、待机的日历/歌词/封面、到点前台卡与待办托盘、
新闻收藏/已读回写、标签排序、轮转表增删改、浮层胶囊计时器、桌面 Widget、Compose 迁移（需 Gradle 构建机）。
