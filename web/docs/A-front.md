**1. 手机端流畅 Top5（按收益/投入比）**

1) `app.js:120` 的 `cache:"no-store"` 实际作用于**所有** API（与 brief「只用于收藏」不符），绕过了浏览器/nginx 缓存。改成 default，并给 nginx `/stocks/` 的 feed/board/market/hot 加 `Cache-Control: private,max-age=15,stale-while-revalidate=60`。冷启和 TTL 过期后的切页各少一个 1–3s 隧道往返；改动 1 行代码 + 3 行配置。
2) `style.css:42,162,494` 顶栏/底栏仍是 `backdrop-filter:blur(14px)`，改纯色 `var(--bg)`。滚动时不再每帧采样背景，专治滚动掉帧。
3) `app.js:1012 applyBoard` 每 15s 无条件重写持仓/关注两块 `innerHTML`，`bindRows`(1048) 还给每行挂 8 个监听。数据未变就跳过、价格用 `textContent` 局部更新、事件委托到列表容器。治滚动与点击（点按不再和重绘抢主线程）。
4) `app.js:417` `applyFeed` 立即 `loadHot()`，冷启时 9.6s 的 hot 请求与首屏抢隧道。改 idle/IntersectionObserver 触发，并先给 `#hot-body` 骨架。治首屏等待和滚动突现。
5) `app.js:2550 boot` 只持久化 board/feed，首次切「笔记/热门」仍空等 1 RTT。notes/hot 也写 localStorage（带 ts）先画后刷；`activateView` 记录/恢复各页 `scrollTop`。治切页。

**2. 单文件演进**

不引框架（4 个页签不值 40KB+ 和 JSX 构建），走原生 ES module 零构建。第一步：`git init`；把 1–143 行的 helper/api/state 抽成 `static/js/core.js`，`app.js` 顶部 import，其余不动，`?v=85`，人工过 4 个页签。之后按 fmtReport→kline→notes→hot/live→board/stock→market→main 逐块搬，每步一 commit；模块导出 `{load,render}` 自注册，全局只剩 main。若首载多文件请求变慢，再按页 `import()` 懒加载，别引入打包器。

**3. 后端冷启动与浪费**

9.6s 来自 `hot.payload`→`build()` 串行打上游：`_em` 最多 4 次（今日还重复一次）、`_ths_pool` 3 页、`concepts`、`boards` 2 次、`trading_days` 调 kline，今日+昨日十几个请求（hot.py:103–201/278–354/424–451）。修法：lifespan 启动即 `to_thread(hot.payload)` 预热，并定时 10:00/15:05/盘中 5min `hot.save`；`data/hot/` 只有 1 个 live 快照，说明定时任务没跑。`payload` 先回磁盘快照、后台刷新（SWR），重启 0s 出数。build 内 EM/THS 并发、复用首次 `_em(today)`、先 `load(prev,"close")` 再决定 build（现在 428 行结果立刻被 430 行覆盖）。

浪费：`app.py:313` 的 `hot_day` 前端从未使用，却会触发 kline 上游，删；`boot` 串行 board+feed（317）改 async+gather；kline/chip/fundflow 零缓存，重复点同一只股每次重抓，加 TTL；`feed` 每次回 200 条 live 只画 10 条，裁到 30；`live_loop` 深夜也每 5min 抓财联社。

**4. 传输层**

先纠正前提：10Mbps=1.25MB/s，boot 约 0.1MB、hot 27KB，传输都 <0.1s；瓶颈是隧道 RTT/TTFB 1–3.5s。排序：① Service Worker（scope `/stocks/`）缓存 app shell+上次 `/boot`，导航 2s 超时回落缓存并后台更新，省 0.5–3.5s TTFB 且断网可开（APK WebView 支持，微信内不支持则降级）；② API 可缓存化/304（即第 1 节第 1 条），省往返而非字节；③ idle 预取 notes/hot、`touchstart` 预取个股 kline；④ 响应裁剪（live 200→30、hot 三份 `_lean` 只让 latest 带 members），省解析和内存为主；⑤ gzip 已够。

**没必要：图片/图标处理**——页面没有图片，只有 emoji+canvas，APK 仅 17KB。HTTP/2、brotli/更高压缩级别也基本没必要：只有 1 CSS+1 JS，带宽不是瓶颈，且 nginx 未编 brotli（`nginx -V` 无该模块）。
