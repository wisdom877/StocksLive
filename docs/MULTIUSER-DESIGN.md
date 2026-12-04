# 黄杨工作台 · 多用户系统设计文档（v4，2026-12-04）

> 适用范围：`web/` 后端（FastAPI + SQLite）与 11 个前端 JS。
> 当前状态：**M1 身份层（`7c91139`）与 M2 数据隔离均已在 `feat/16-multiuser` 落地，未上线；M2 实测见 `MULTIUSER-M2.md`。**
> 本文所有数字均为实测，命令与取数位置写在第七、八节，便于复核。

## 1. 目标与范围

| 层级 | 目标 | 状态 |
|---|---|---|
| P0 | 单口令 → 多账号身份，会话可撤销、可疑登录可追 | 已落地（M1） |
| P1 | 私有数据按账号隔离（持仓/笔记/报告/标签/提醒/工作台） | 已落地（M2，本地验证） |
| P1.5 | 通知按账号投递（设备表 per-uid） | 未开工（M3，归 09 席） |
| P2 | 邀请码注册、配额、审计看板、租户（团队）维度 | 未开工（M4） |

非目标（本版明确不做）：跨租户共享行情数据以外的业务库拆分、OAuth/SSO、付费与计费、多地域部署。

## 2. 现状盘点（实测）

| 指标 | 数值 | 取数 |
|---|---|---|
| 后端主文件 | `app.py` 4115 行 | `wc -l web/app.py` |
| 路由数 | 171 | `grep -c '^@app\.'` |
| 鉴权引用 | 133 处 | `grep -c require_auth` |
| 存储层 | `store.py` 4291 行 / 199 函数 | `wc -l`、`grep -c '^def '` |
| SQL 总数 | 364（SELECT 199 / INSERT 48 / UPDATE 61 / DELETE 56） | 正则计数 |
| 表 | 30 张 = 23 私有 + 7 公共/系统 | 库内 `sqlite_master` |
| 前端 | 11 个 JS、958 个顶层声明、16 个 localStorage 键 | `static/*.js` |
| 库体积 | 21.5MB 页；news + autoindex 占 92.8%，私表仅 1.5MB（7.2%） | `dbstat` |
| 读并发 | 20 路 1271 轮/s，P95 81.4ms（≈5000 QPS 理论） | 压测脚本 |
| 写并发 | 1→20 写者 494→1152 写/s，P95 3.6→8.8ms | 合成库 |
| 口令校验 | PBKDF2-200k 单次 44.4ms（单核 23 次/s） | 实测 |

关键含义：**读不是瓶颈，写与口令校验才是**；私表体积小，加列与重建成本低（实测迁移 0.33s）。

## 3. 总体架构（对标飞书/抖音的四层范式）

```
接入层    nginx(443, /stocks) → FastAPI
身份层    authmu：users / sessions / auth_fail / auth_audit（本次新增）
数据层    store：user_id 归属 + 公共行情表（news/quotes）不分租
前端层    11 JS 单一全局作用域 → 切号必须强制 reload
```

两级归属：`tenant_id`（团队，P2 预留，当前固定 `t0001`）+ `user_id`（账号）。私有表只按 `uid` 过滤，公共表（news、stock_live_news、qdi_*、meta）全站共享，避免行情重复抓取——这也是 N 用户行情成本≈1 用户的来源（`quote_service` 已有 SWR + 单飞）。

## 4. 数据模型

### 4.1 新增（M1 已建）

```sql
users(uid PK, username UNIQUE COLLATE NOCASE, phash, salt, role, active, must_change, created_at, last_login)
sessions(token PK, uid, created_at, expires_at, ip, ua)          -- 索引 uid
auth_fail(id PK, username, ip, ts)                               -- 索引 (username, ts)
auth_audit(id PK, ts, uid, username, action, ok, ip, ua, detail)
```

### 4.2 私有表加列（expand）

23 张：`groups / stocks / notes / reports / report_reads / report_sections / stock_flags / alerts / alert_events / stock_flag_tomb / news_tomb / trash / tag_marks / digest_marks / work_types / work_tasks / focus_modes / focus_steps / focus_step_done / focus_runs / shift_types / shift_rosters / shift_overrides`。

统一 `user_id TEXT NOT NULL DEFAULT 'u0001'`，`u0001` = 历史数据归属 owner。索引按查询热度加 `(user_id, ...)` 复合前缀。

### 4.3 必须重建表的 10 张（约束里含唯一性，无法 ALTER）

| 表 | 约束 |
|---|---|
| `stocks` | `code UNIQUE` → `(user_id, code)` |
| `news_tomb` | `hash UNIQUE` → `(user_id, hash)` |
| `reports` | `(day, kind)` 唯一 |
| `report_reads` | PK `report_id` → `(user_id, report_id)` |
| `report_sections` | PK `(report_id, section, stock_code)` |
| `stock_flags` | `(code, title)` |
| `alerts` | `(code, kind)` |
| `stock_flag_tomb` | PK `(code, title)` |
| `tag_marks` | PK `(tag, code)` |
| `focus_step_done` | PK `(day, mode_id, step_idx)` |

重建一律走“建新表 → 拷数据（按原列投影）→ 换名 → 重建索引 → `foreign_key_check`”，不 `DROP` 原表直到校验通过。

## 5. 鉴权与会话

- 口令：PBKDF2-SHA256 200k，`hmac.compare_digest` 恒时比较；`salt` 16 字节随机。
- 会话：服务端 `sessions` 表，cookie 值 `mu.<token>`，`HttpOnly; Path=/stocks; SameSite=lax`，TTL 24h（API token 30d）。
- 中间件：解析 cookie / `Authorization: Bearer` → `request.state.uid`；`is_authed` 认这个 uid（否则 133 处 `require_auth` 会把新会话全部打成 401——本次已踩过）。
- 兼容：旧签名 cookie（`exp.hmac`）、旧 Bearer、`X-App-Key`、`?k=` 全部映射 `u0001`。老 App 不改代码可继续用。
- 撤销：`logout` 删除 token；改密 `revoke_user` 全撤；`set_password` 同时清失败计数。
- 锁定：同用户名 10 分钟 5 次失败 → 锁 15 分钟；审计 `detail=locked`。
- 审计：只记动作/结果/IP/UA，不记明文口令。

## 6. API

现有（行为不变）：`POST /api/v1/login|logout|token|password`、`GET /api/v1/session`（新增返回 `uid/username`）。

新增（M1）：

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/v1/users` | admin | 列表 |
| POST | `/api/v1/users` | admin | `{username,password,role}`，密码≥8，`must_change=1` |
| POST | `/api/v1/users/{uid}/password` | admin | 重置，默认撤销该用户全部会话 |
| GET | `/api/v1/me/sessions` | 登录 | 自己的会话（token 只回前 8 位） |

错误码：401 未登录/口令错/锁定；403 非 admin；400 参数或重名。

## 7. 迁移（expand-contract）

七步：①备份 → ②`--dry-run`（打印计划）→ ③`--apply`（自动二次备份）→ ④行数+内容哈希校验（按原列投影，行序无关）→ ⑤`foreign_key_check` → ⑥索引核对（18/18）→ ⑦`VACUUM`（体积 21.5→19.4MB，-9.6%）。

实测：13 表加列 0.02s + 10 表重建 0.04s + VACUUM 0.27s = **0.33s**；23/23 表哈希一致；幂等复跑 0.08–0.14s。

脚本：`web/scripts/migrate_multiuser.py`（`--db`、`--dry-run`、`--apply`）。备份命名 `<db>.mu-backup-<ts>`。

## 8. 前端切号

11 个 JS 共用全局作用域、958 个顶层声明、16 个 localStorage 键；401 单点处理在 `app-base.js:525`。切号必须：清 `uid` 相关键 → `location.reload()` 强制重建全局态 → 避免任何跨账号内存残留。M2 前不得开放前端账号切换入口。切号入口按施工顺序归 M2.5（与通知多用户化同批），本轮只做后端隔离。

## 9. 通知（M3，归 09 席）

现状 `notify.py` 单配置单接收人（ntfy topic / Bark key），`price_events` 读全局 `alerts`。改造：`devices(uid, channel, endpoint, secret)` + 事件按 `alerts.user_id` 路由；发送端做去重与静默窗口。归 09 席实现，本席只出接口约定。

## 10. 性能与容量

- 读：5000 QPS 量级（20 路 1271 轮/s），足够当前规模；加 `user_id` 过滤后索引命中，预计 P95 变化 < 10ms。
- 写：SQLite 单写者，20 并发写 P95 8.8ms；用户数上行后写入会先饱和——**估算阈值：>50 活跃用户或 >200 写/s 持续 5 分钟，应迁 Postgres**。
- 口令校验：44.4ms/次，单核 23 次/s；登录风暴需限流（建议 5 次/分钟/IP，M1.5）。
- SQLite 专有语法 69 处，迁 Postgres 修正 1.5–2 人日。

## 11. 安全

- `secret / auth.json / appkey` 均 600；`appkey` 内嵌 APK 属长期凭证，需支持轮换窗口（新旧并存 7 天）。
- 失败锁定按用户名计数 → 可被恶意锁他人账号（DoS 面）；M1.5 加 IP 维度 + 指数退避。
- 会话表随登录增长，30 天过期清理；量大后加每日清理任务。
- 审计保留 90 天，敏感动作（建号/重置/改密/登出全部设备）必记。

## 12. 里程碑与工期（7.5 人日）

| 阶段 | 内容 | 人日 | 状态 |
|---|---|---|---|
| M0.5 | expand 迁移脚本 + 演练 | 1.0 | ✅ 完成（0.33s，23/23） |
| M1 | 身份层 | 1.5 | ✅ 完成（`7c91139`） |
| M2 | 数据隔离（23 表 SQL 改写；前端切号拆到 M2.5） | 3.0 | ✅ 已落地（`2f91b0e`，本地双账号验证） |
| M2.5 | 前端切号 + 通知多用户化（09 席） | 1.0 | ⬜ 未派工 |
| M3 | 邀请码/配额/审计看板 | 1.0 | ⬜ |
| 合计 | | 7.5 | 已用 2.5 |

## 13. 验收口径

1. 老客户端与脚本零改动可用（回归 5 条：旧口令登录、`X-App-Key`、`?k=`、Bearer、定时任务 health）。
2. 两个账号互不可见：`stocks/notes/reports/alerts` 各建 1 条，换号查不到，且 SQL 层有 `user_id` 条件（不是前端过滤）。
3. 会话可撤销：登出后 5 秒内旧 cookie 401。
4. 迁移可回滚：备份还原后 23/23 哈希回到迁移前值。
5. 性能不劣化：P95 读 ≤ 100ms（20 并发），写 ≤ 15ms。
6. 审计可追：登录成功/失败/锁定/建号/改密各留痕。

## 14. 风险与回滚

| 风险 | 处置 |
|---|---|
| 只上 `app.py` 不上迁移 | `authmu.init()` 自建表，owner 未 bootstrap 时老口令仍可用（降级可接受） |
| 迁移中断 | 备份 `<db>.mu-backup-<ts>`，停服→还原→重启，回滚点记台账 |
| SQL 改写漏表 | 用 `dbstat` + 双账号对拍（同 SQL 不同 uid 结果集必须不同） |
| 前端跨号残留 | 强制 reload + 清 localStorage 白名单 |
| 会话泄漏 | token 只存服务端，日志不回显；`me/sessions` 只回前 8 位举 |

## 15. 当前落地清单（截至 2026-12-04 18:41）

- ✅ `web/authmu.py`（新增，约 340 行）
- ✅ `web/app.py`（+144/−15：中间件、登录、管理端点、兼容映射）
- ✅ `web/scripts/migrate_multiuser.py`（`2fe4e52`）
- ✅ `docs/MULTIUSER-M1.md`（实现说明与实测）
- ✅ `store.py` 的 `user_id` 过滤（M2，23 表全覆盖，`2f91b0e`）
- ⬜ 前端切号 UI 与强制 reload（M2.5）
- ⬜ 通知 per-uid（M3）
- ⬜ 上线（卡 SSH，唯一通道 VNC/云助手）
