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
| 7 | 实时新闻参数位错 | 后台 `stock live news sync failed: Incorrect number of bindings` | 公共表 `news` 查询恢复 `(since,)` | 日志零告警 |
| 8 | 聚合/同步漏 uid | 总览把别人专注时长算进来（135 分钟对 135 分钟） | `work_overview`、`work_day_brief`、`_shift_min_map`、`_wk_rep_fill`、`_relayout_rosters`、`_backfill_shift_modes`、`_sync_mode_shifts` 全部加过滤 | owner 135 / alice 0 分钟；任务 1 / 0；当日视图 1/1/0 对 0/0/0 |
| 9 | AI SQL 执行器清理无 uid | 清 `effective_from > end_date` 的空壳轮转表会动到别人 | 该 DELETE 加 `AND user_id=?` | 代码复核 |

## B. 优化

- 新增四条复合索引（`_ensure_user_indexes`，启动自动补齐）：`notes(user_id,deleted,created_at)`、`stocks(user_id,sort)`、`work_tasks(user_id,due_at)`、`focus_runs(user_id,day)`。
- SQL 层并发实测（10 线程 × 30 次 `list_stocks`）：owner 566 QPS / P50 12.4ms / P95 29.3ms；alice 710 QPS / P50 9.9ms / P95 34.7ms。
- HTTP 单请求 `/stocks` 78–87ms、`/notes` 152–187ms；20 线程并发时跌到 22 rps / P95 1045ms，瓶颈在上游行情刷新而非 SQL，已记录、暂不动行情层。
- 迁移幂等：第二次 `--dry-run` 全表 skip；`--apply` 0.35s、23/23 表哈希一致、外键通过、索引 20 个。

## C. 未修（记录在案）

- `_migrate()` 里 `stocks.bucket='hold'` 与首灌种子（601–623 行）仍按 owner 执行——只在建库瞬间跑一次，不影响多账号。
- 后台任务仍是 owner 单轨：其他账号不自动生成红标/提醒/报告，归 M2.5。
- 上线未做：SSH 22 仍 refused。
