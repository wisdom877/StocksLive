# M2 排障与优化记录（2026-04，分支 feat/16-multiuser）

## A. 已修缺陷（按严重度）

| # | 缺陷 | 表现 | 修法 | 验证 |
|---|---|---|---|---|
| 1 | 迁移默认值写成 `INTEGER DEFAULT 1` | 老库行归属成 `1`，owner 看不到 51 只自选、266 条笔记 | 改 `TEXT NOT NULL DEFAULT 'u0001'`，并对已迁库 `UPDATE … WHERE CAST(user_id AS TEXT)='1'` 回填 | owner `/stocks` 51、`/notes` 189（别名切回正常） |
| 2 | `shift_overrides` 主键只有 `day` | 两个账号对同一天调班互相覆盖 | 迁移脚本新增重建项 `PRIMARY KEY(user_id, day)`；写入改 `ON CONFLICT(user_id,day)` | 同日 owner=1、alice=4，互不影响 |
| 3 | `shift_types/rosters` 增删改未带 uid | alice 可 PATCH/DELETE owner 的班次 | 所有 `shift_*` 读写加 `AND user_id=?` | alice PATCH owner 班次 id=1 → 400「没有这个班次」，owner 两个班次名未变 |
| 4 | `news_tomb` 全局读写 | A 删掉的新闻，B 也永远收不到 | 读/写/30 天清理/恢复删 tomb 全按 uid | 双账号 notes 计数不再互串 |
| 5 | 收藏新闻↔笔记同步全局 | 收藏写进共享 notes 表 | 同步查询/更新/插入/删除按 uid | 同上 |
| 6 | 空账户快照 KeyError | 新用户 `/boot`、`/board` 500 | `quotes_snapshot([])` 返回 `server_time/market/quotes` 骨架 | 24 个接口双账号全 200，零 5xx |
| 7 | 实时新闻参数位错（两处） | 后台 `stock live news sync failed: Incorrect number of bindings` | 公共表 `news` 查询（`search_live_recent` 与 `sync_live_news`）恢复 `(since,)` | 重启日志 0 告警 |
| 8 | 聚合/同步漏 uid | 总览把别人专注时长算进来（135 分钟对 135 分钟） | `work_overview`、`work_day_brief`、`_shift_min_map`、`_wk_rep_fill`、`_relayout_rosters`、`_backfill_shift_modes`、`_sync_mode_shifts` 全部加过滤 | owner 135 / alice 0 分钟；任务 1 / 0；当日视图 1/1/0 对 0/0/0 |
| 9 | AI SQL 执行器清理无 uid | 清 `effective_from > end_date` 的空壳轮转表会动到别人 | 该 DELETE 加 `AND user_id=?` | 代码复核 |

## A3. 跨模块 SQL 收口（23a6a46）

`qdi.snapshot` 读持仓、`brief` 写报告段落、`notify` 读写任务、`app` 撤销已读四处补齐 `user_id`；全 `web/*.py` 扫描后私有表未隔离语句为 0（余 3 条是 app.py 里的接口示例文本）。
回归：13 个主接口双账号全 200、零 5xx，启动日志零告警。

## A2. 后台任务多用户扇出

`app._for_each_user(fn)`：按 `authmu.active_uids()` 逐账号 `store.set_uid(u)` 跑同一份任务，单账号失败只记日志不影响其他账号；启动时与每 5 分钟的报告同步、每小时个股新闻匹配、回收站清理、摘要清理全部走扇出。
配套：`sync_reports` 的文件签名缓存改成 `uid:路径` 分键，否则第二个账号会被第一个账号的签名跳过；公共表 `news` 的查询参数位复位。
验证：alice 加 600519 后直接 `flag_push` → alice 红标 1 条、owner 仍 34 条；重启日志零告警。

## B. 优化

- 新增四条复合索引（`_ensure_user_indexes`，启动自动补齐）：`notes(user_id,deleted,created_at)`、`stocks(user_id,sort)`、`work_tasks(user_id,due_at)`、`focus_runs(user_id,day)`。
- SQL 层并发实测（10 线程 × 30 次 `list_stocks`）：owner 566 QPS / P50 12.4ms / P95 29.3ms；alice 710 QPS / P50 9.9ms / P95 34.7ms。
- HTTP 单请求 `/stocks` 78–87ms、`/notes` 152–187ms；20 线程并发时跌到 22 rps / P95 1045ms，瓶颈在上游行情刷新而非 SQL，已记录、暂不动行情层。
- 迁移幂等：第二次 `--dry-run` 全表 skip；`--apply` 0.35s、23/23 表哈希一致、外键通过、索引 20 个。

## C. 未修（记录在案）

- `_migrate()` 里 `stocks.bucket='hold'` 与首灌种子（601–623 行）仍按 owner 执行——只在建库瞬间跑一次，不影响多账号。
- 通知推送（微信/设备）仍只投 owner 设备，per-uid 设备表归 M2.5（09 席）。
- 前端切号 UI 未做，归 M2.5。
- 上线：2026-12-04 夜间执行（SSH 22 恢复间歇可达），走三方合并 + 生产库拷贝演练。

## 追加修复（2026-12-04 部署前生产库演练发现）

| # | 缺陷 | 后果 | 修法 |
|---|------|------|------|
| 10 | 迁移重建表的复制语句硬编码 `SELECT …,1` | 生产库 stocks/stock_flags 等 11 张重建表回填出 user_id='1'，owner 看不到自己的数据（本地库行数少、未覆盖到） | 改为 `'u0001'`，并在迁移后加「user_id 必须是 u 开头」的硬校验 |
| 11 | 收藏状态存在公共表 `news.saved` | A 收藏新闻，B 的收藏夹/收藏数也+1；A 删收藏会把 B 的收藏清掉；搜索里「已收藏」还会被所有人隐藏 | 收藏唯一真源收敛到本人 `notes(kind='news')`；`count_saved`/`list_saved`/`toggle_save`/搜索/报告摘录保留清理全部改按 user_id 判定，`news.saved` 不再读写 |
| 12 | 新闻已读状态存在公共表 `news.read_at` | 一个人读完实时资讯，其他人的未读角标直接归零；「已读」列表互相串 | 新增私有表 `news_read(user_id, news_id, read_at)`，收件箱未读/已读/计数、按页标已读、次日自动已读全部走本人视图；迁移时把旧 `news.read_at` 回填给 owner（本次 5983 条） |
| 13 | `DELETE /api/v1/notes/{id}` 不管删没删到都回 `{"ok":true}` | 越权删除看起来「成功」，前端无法提示，问题被掩盖 | `delete_note` 返回是否命中本人行，未命中回 404 |
| 14 | 删除一条实时资讯会 `DELETE FROM notes WHERE news_id=?` 把所有账号的收藏笔记一起删掉 | 已修：加 `AND user_id=?`，只删本人。**未修（已知限制）**：该动作仍会删掉公共表 news 的那一行，多账号下这条资讯对所有人消失；按用户隐藏需把「隐藏」落成私有表 `news_hidden` 并在收件箱/时间流/搜索加过滤，归 0.1.0 |
| 15 | 通知取任务的 SQL 窗口只看 `due_at`，推迟过的任务（`snooze_at` 更晚）落不进窗口 | 「晚点提醒」形同失效：推迟到 20:40 的任务在 20:35 扫不到，线上旧版曾用 `eff` 表达式避开 | 窗口改用 `CASE WHEN snooze_at > due_at THEN snooze_at ELSE due_at END`，并保留 `user_id` 过滤；实测旧口径命中 0、新口径命中 1 |

## 追加修复（0.0.9，多用户「成品」链路）

| # | 缺陷 | 后果 | 修法 |
|---|------|------|------|
| 16 | `POST /api/v1/login` 响应不带 `must_change` | 新建账号首次登录拿不到「该改密了」的信号，只能一直用主人给的初始口令 | `_session_response` 加 `must_change`（`authmu.must_change()` 只读取值），前端登录后按此提示 |
| 17 | `POST /api/v1/password` 只校验 owner 口令 | 普通成员没有改密入口，主人一旦把初始口令告诉成员就无法收回 | 改为任意账号改自己密码：普通账号走 `authmu.verify` 校验原密码，改后 `set_password(uid)` 吊销旧会话并重发；owner 仍同步 `auth.json` |
| 18 | 前端无账号入口，后端 `users` 接口只能 curl | 多用户对用户等于不存在：登录不能选账号、主人不能建号/停用/删除 | 登录页加账号框、更多面板加账号行、新增账号管理面板；`PATCH`/`DELETE /api/v1/users/{uid}` 承接启用停用与删除 |
