# android-native · 黄杨工作台安卓原生版

真原生 APK：单 Activity + 原生 View 体系，**不含任何 html/js/css，不初始化 WebView**。
与 `App/`（iOS）、`HD/`、`web/`、`stock-site/` 零共享文件；删掉本目录即完全回到现状。

## 构建（无需 Gradle / Android Studio）

```bash
export JAVA_HOME=/home/user/build/jdk-17.0.12+7
export ANDROID_SDK_ROOT=/home/user/build/sdk
./build.sh                 # 产物：build/黄杨科技-Android-0.0.7-b01.apk（默认构建号 01）
BUILD_NO=02 ./build.sh     # 换构建号，versionCode 自动 = 7*100+2
```

链路：`aapt2 compile → aapt2 link → javac → d8 → zip(classes.dex) → zipalign -p 4 → apksigner`。
签名沿用 `keystore/astock.keystore`（口令 `astockjournal`，DN=A Stock Journal），包名 `com.astock.journal`，可与旧壳覆盖安装。

## 自检

```bash
python3 tools/native_isolation_check.py        # 六条门禁 + 令牌一致性
python3 tools/make_icons.py                    # 从 iOS 的 icon-1024.png 重生成五档图标 + adaptive 两层
python3 tools/tokens_from_css.py --check       # style.css 令牌是否漂移
javac -d /tmp/rt app/src/main/java/com/yang/workbench/Rules.java tools/test/RulesTest.java \
  && java -cp /tmp/rt RulesTest                # 同分钟合并规则 9 条断言
```

## 六条门禁（任一不过即不出包）

1. 源码无 `WebView` 引用；2. APK 内无 html/js/css；3. 无跨目录引用；4. 包名/版本/签名密钥一致；
5. **APK 自带清单里每个组件解析出的类都存在于 `classes.dex`**（b01 装不上就是这条没查：清单写
`.LoginActivity`、包名 `com.astock.journal`、类在 `com.yang.workbench`，解析出不存在的类 → 点开闪退）；
6. **五档启动图标尺寸正确且非占位图**（b01 的图标是旧壳遗留的 374 字节占位图）。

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
| `Page.java` | 页面基类：标题栏 + 内容区 + 加载/错误态 |
| `LoginActivity` | 首启登录 |
| `MainActivity` | 单 Activity 四页 + 玻璃胶囊底栏 |
| `QuotePage` | 自选/持仓/全部 + 组合汇总 + 行点进详情 |
| `WorkPage` | 日程勾选 `PATCH`、长按删除、回车新建 `POST`、班表、专注 |
| `NewsPage` | 盘后报告 + 资讯流 |
| `NotesPage` | 记录检索 + 深浅色开关 |
| `DetailActivity` + `KlineView` | 报价、指标、周期切换；自绘蜡烛 + MA5/10/20 + 量 + 拖动 + 长按十字 |
| `StandbyActivity` | 常亮 + 亮度 0.28 + 沉浸 + 双击退出 |
| `Alarm` | AlarmManager 精确闹钟，同分钟合并成一条通知 |
| `Rules.java` | 纯规则层（无 Android 依赖，可在 JVM 单测） |

## 本包覆盖范围（诚实口径）

已通：登录（密钥/密码）→ 行情三栏 + 汇总、个股详情 + K 线四周期、工作日程增删改、班表、专注清单、新闻报告与资讯流、记录检索与深浅色、待机常亮、到点通知同分钟合并。

未做（列在 `docs/安卓版设计书.md` 附录 B）：AI 助手对话、班次轮转完整算法与调班、专注计时运行态、标签体系增删与排序、筹码/ETF 详情页、设置页、桌面 Widget、离线快照的写回冲突处理。
