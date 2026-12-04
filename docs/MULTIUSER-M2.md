# 多用户 M2：数据隔离（已落地，未上线）

状态：分支 `feat/16-multiuser` 已实现并通过本地双账号端到端验证；**未推送、未部署、未并入 main**。
范围：23 张私有表按 `user_id` 隔离；7 张公共表（news/news_digest/stock_live_news/meta/qdi_fund/qdi_day/sqlite_sequence）保持共享。

## 1. 机制

- `web/store.py` 顶部 `contextvars.ContextVar("uid")`，`set_uid()/uid()`，默认 `u0001`（后台任务不传时按 owner 语义，不会因缺省写成空）。
- `web/app.py` 的 `_uid_middleware` 解析出身份后立即 `store.set_uid(...)`，线程池里每个请求各自一份上下文，互不串。
- SQL 三类改写：读加 `AND user_id=?`；写加列；复合唯一约束改 `(user_id, …)`（见迁移脚本 REBUILD 十张表）。
- 报告（reports/report_sections）改为私有：报告正文按账号入库，已读状态 `report_reads(user_id,report_id)`。
- 新用户首次打开排班页自动种一份班次/轮转（`_shift_rows` 内懒加载），空账户不再看到空白班表。

## 2. 迁移

`web/scripts/migrate_multiuser.py`：`--dry-run` 预演、`--apply` 执行、自动备份、逐表哈希校验、幂等。
本轮修正一处默认值：早期脚本 `user_id INTEGER DEFAULT 1`，与身份层字符串 uid 不兼容，已改为 `TEXT NOT NULL DEFAULT 'u0001'`；已迁移的库用 `UPDATE … SET user_id='u0001' WHERE CAST(user_id AS TEXT)='1'` 回填。
本地 22MB 库实测：13 表加列 + 10 表重建 + 补 5 个索引，0.64s，23/23 表行数与内容哈希一致，外键检查通过。

## 3. 实测（2026-12-04 18:50–19:05，本地 8125，双账号 owner + alice3）

| 检查项 | owner | alice | 判定 |
|---|---|---|---|
| `/api/v1/stocks` 条数 | 51 | 0 | 隔离 |
| `/api/v1/notes` 条数 | 189 | 1 | 隔离 |
| `/api/v1/reports` 条数 | 52 | 0 | 隔离 |
| `/api/v1/groups` 条数 | 1 | 0 | 隔离 |
| `/api/v1/work/shift` 班次/轮转 | 2 / 1 | 2 / 1（各自种子） | 各自独立 |
| `/work/overview` 专注分钟 | 135 | 0 | 隔离 |
| `/work/overview` 任务总数 | 1 | 0 | 隔离 |
| `/work/day` 当日任务/专注/批注 | 1 / 1 / 0 | 0 / 0 / 0 | 隔离 |
| 24 个主要 GET 接口 | 全 200 | 全 200 | 无 5xx |

越权用例：alice 删除 owner 的笔记 → 接口返回未删除，owner 侧笔记仍在；alice 建新用户 → 403。

## 4. 本轮顺带修的两个空账户缺陷

1. `quote_service.quotes_snapshot([])` 返回空 dict，`/boot`、`/board` 取 `server_time` 抛 KeyError 500 → 补完整骨架（server_time/market/quotes）。
2. `search_live_recent()` 误把 `uid()` 绑进公共表 `news` 的参数位 → 绑定数不匹配，实时新闻同步告警 → 已改回 `(since,)`。

## 5. 未做

- 后台任务已按账号扇出（报告同步、个股新闻匹配、回收站/摘要清理），红标与报告各账号独立；通知推送仍只投 owner 设备（M2.5，09 席）。
- 前端切号 UI 与 958 条顶层声明的强制 reload；M3。
- 上线：SSH 22 不可达，需腾讯云控制台云助手/VNC 通道，迁移脚本尚未上机。
