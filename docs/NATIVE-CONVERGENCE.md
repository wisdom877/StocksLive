# 双轨收敛路线（O8）：网页壳 → 全原生

## 现状（2026-12-24 盘点）

StocksLive 现在是「原生为主、网页兜底」的双轨，实际进度比想象靠前：

| 能力 | 原生 | 网页 | 说明 |
|---|---|---|---|
| 行情 / 工作（日程·专注·排班）/ 新闻 | ✅ SwiftUI | — | 底栏三格全原生（NativeRootView） |
| 待机轮播 | ✅ StandbyView 六页 | 旧 standby 页 | 原生已替代，含健康/音乐页 |
| 账号 / 设置 | ✅ | — | TokenStore Keychain + REST Bearer |
| 到点提醒排程 | 部分 | syncAlarms 在 WebViewController | 通知排进系统靠网页把任务清单喂给壳 |
| 健康数据 | HealthBridge（壳） | 网页消费 snapshot | 桥把 HealthKit 数据 evaluateJavaScript 给网页 |
| 音乐控制 | MusicNow（壳） | 网页发指令 | 同上，指令通道在网页 |
| 蓝牙心率 | BleHeart（壳） | 网页展示 | 心率中心 HeartRateCenter 已原生共享 |
| 小组件 / 灵动岛 | Widget target | — | DndLiveWidget 已原生 |
| 快捷指令 / 专注联动 / 通知按钮 / APNs | ✅ 代码就绪（F3–F7） | — | 待集成方接 AppDelegate/NativeRoot |
| WebViewController | 已从 iPhone/HD target 排除 | 源码还在仓库 | project.yml excludes，网页轨实际已不进包 |

关键判断：**网页轨已经不进包了**，剩下的「双轨」是壳层桥（HealthBridge/MusicNow/
syncAlarms）还按网页消费者的接口形状在写。收敛 = 把这些桥的消费方换成原生，
最后删网页源码与桥的 JS 通道，而不是再迁页面。

## 原生化顺序建议

### 第 1 步：待机 / 工作（已原生，收尾）
- 做什么：待机六页数据接全（日程页现在是「暂无日程」占位，接 WorkStore；
  健康页恢复分 F6 已接 UserDefaults，等 HealthBridge 写值）；专注页与
  F3/F5 意图打通（intent.pendingFocus 消费后落到专注 tab）。
- 风险：低。纯原生内部接线。
- 验收：待机日程页显示真实今日安排；Siri「开始专注」冷启动直达专注页；
  专注模式开自动进待机真机验证一次。

### 第 2 步：通知原生化（去 syncAlarms 网页依赖）
- 做什么：原生 WorkStore 成为提醒清单的唯一数据源，排程逻辑从
  WebViewController.buildAlarms 搬到原生 NotificationScheduler：
  同 identifier 覆盖、stale 对账（**注意排除 `-snooze-` 条目**，F4）、
  categoryIdentifier=WK_ALARM、userInfo 带 id/title/body。
  APNs（F7）开通后服务器可推，本地排程退为离线兜底。
- 风险：中。提醒是「到点必须响」的强承诺，历史上出过对账误删导致不响；
  迁移期双写（原生+旧路同 identifier 覆盖是安全的，因为 add 同 id 即替换）。
- 验收：杀进程/重启后提醒照响；改期、删除后旧通知不再响；snooze 后
  10 分钟再响且不被对账清掉；锁屏按钮（知道了/10分钟后）可用；
  待发通知数 ≤64 且无僵尸条目。

### 第 3 步：健康桥原生化
- 做什么：HealthBridge 去掉 evaluateJavaScript 通道，改为原生发布：
  心率走 HeartRateCenter（已有），汇总指标写 UserDefaults/App Group
  （health.recoveryScore、health.sleepMinutes 已约定）+ ObservableObject
  供待机健康页/晨间页消费。恢复评分算法在桥内算（睡眠时长+HRV+静息心率），
  口径写进代码注释，避免和网页旧口径悄悄不一致。
- 风险：中。HealthKit 授权与 entitlement 是闪退雷区（无能力时
  requestAuthorization 直接杀进程，现有 hasHealthEntitlement 守卫必须保留）；
  评分口径变化用户能感知，要提前对齐。
- 验收：无 HealthKit 能力的包不闪退、只报状态；授权后待机健康页出
  恢复分与睡眠；晨间时钟页一行显示正确；与健康 App 睡眠时长误差 <15 分钟。

### 第 4 步：音乐 / 蓝牙指令原生化
- 做什么：MusicNow.command 的调用方已是原生待机页，删 JS 指令入口，
  改为类型化 Swift API；BleHeart 同理只保留原生启停。
- 风险：低。调用面小。
- 验收：待机音乐页切歌/暂停正常；蓝牙心率连接与断开重连正常。

### 第 5 步：网页降级为兜底 → 删除
- 做什么：确认无任何原生功能依赖网页后，删除 WebViewController.swift、
  BootSplashView 的网页分支、桥的 JS 通道代码；web/ 目录（stock-site 服务端）
  **不动**——那是后端与安卓/浏览器端，与 iOS 网页轨是两回事。
  保留一个版本周期的「网页兜底」开关（如设置里打开 api.wisdomhqq.top 的
  SFSafariViewController）再彻底删，给原生缺口留逃生门。
- 风险：低（前四步验收过的前提下）。主要风险是删早了发现某个长尾页面
  （如合同智审、资料库）只有网页版——删前逐页清单核对。
- 验收：包体积与启动时间记录前后对比；全功能清单逐项真机过一遍；
  连续一个版本无「要开网页才能用」的反馈后删兜底开关。

## 原则

- 每步可独立回滚：桥的旧通道在新消费方验收前不删。
- 数据口径（恢复分、提醒对账）迁移时写明新旧差异，不静默变化。
- 服务器（stock-site）API 是双轨共享层，原生化不动接口形状，
  只在确有需要时加字段（如 push/token），保持安卓端不受影响。
