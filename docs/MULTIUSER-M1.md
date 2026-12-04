# 多用户 M1：身份层（已落地，未上线）

状态：分支 `feat/16-multiuser` 本地实现并通过端到端测试；M2 数据隔离已在同一分支落地（见 `MULTIUSER-M2.md`）；**未推送、未部署、未并入 main**。
范围：身份与会话（M1）。数据隔离（M2）已完成，23 张私有表按 `user_id` 过滤。

## 已实现

| 能力 | 实现 | 位置 |
|---|---|---|
| 用户表 | `users(uid, username, phash, salt, role, active, must_change, created_at, last_login)` | `web/authmu.py` |
| 会话表 | `sessions(token, uid, expires_at, ip, ua)`，可单点撤销 | 同上 |
| 口令校验 | PBKDF2-SHA256 200k，`hmac.compare_digest` 恒时比较 | 同上 |
| 失败锁定 | 同用户名 10 分钟内 5 次失败 → 锁 15 分钟；改密即解锁 | 同上 |
| 审计 | `auth_audit(ts, uid, username, action, ok, ip, ua, detail)`，不记口令 | 同上 |
| 会话贯通 | 中间件解析 `mu.<token>` → `request.state.uid`；`is_authed` 认它 | `web/app.py` |
| 旧口令兼容 | 不带 username 的登录仍按 owner 单口令，映射 `u0001` | 同上 |
| 旧通道兼容 | 旧签名 cookie、旧 Bearer、`X-App-Key`、`?k=` 一律映射 `u0001` | 同上 |
| 管理端点 | `GET/POST /api/v1/users`、`POST /api/v1/users/{uid}/password`、`GET /api/v1/me/sessions` | 同上 |
| 登录/登出 | `/api/v1/login` 支持 `{username,password}`；`/logout` 撤销服务端会话 | 同上 |

## 兼容性（关键）

- 老客户端只发 `{"password": ...}`：走 owner 分支，行为与上线前一致，只是 cookie 变成可撤销的 `mu.<token>`。
- 老脚本用 `X-App-Key` / `?k=`：继续可用，映射 `u0001`。
- 旧 24 小时签名 cookie：`_verify` 仍认，过期自然淘汰。
- 改密：`auth.json` 与 `users` 表同步写，并撤销 owner 全部旧会话。

## 实测（2026-12-04 18:36–18:39，本地 8125 端口）

| 场景 | 结果 |
|---|---|
| 未登录 `/api/v1/session` | `authed=false, uid=null` |
| owner 旧口令登录 | `uid=u0001`，Set-Cookie `mu.…` |
| 建 alice | `uid=u65012ccc`，`must_change=1` |
| alice 登录后 `/session` | `authed=true, username=alice` |
| alice 访问 `/api/v1/groups`、`/api/v1/notes` | 200（会话贯通修复后） |
| 无会话访问 `/api/v1/groups` | 401 |
| alice 建用户 | 403（非 admin） |
| 重复用户名 | 400 |
| 5 次错口令后正确口令 | 401（已锁定），审计 detail=locked |
| `X-App-Key` / `?k=` / Bearer mu 令牌 | 200 |
| 登出后旧 cookie | `authed=false`（服务端会话已删） |
| 越权删他人笔记 | 目标笔记仍在（删除被过滤，200 但无副作用） |

## 未做（M3 及以后）

1. **数据隔离**：`store.py` 364 条 SQL 尚未按 `user_id` 改写；今天登录不同账号看到同一份数据。
2. 前端切号强制 reload（958 个顶层声明 + 16 个 localStorage 键）。
3. 邀请码 / 注册流、改密页面 UI。
4. 通知多用户化（per-uid 设备表，归 09 席）。
5. 迁移上线：`migrate_multiuser.py` 与本提交需一起上，否则 `users/sessions` 表不存在。

## 上线顺序（SSH 恢复后）

1. 备份 `data/stock.db` → `migrate_multiuser.py --dry-run`（23/23 哈希）→ `--apply`
2. 同步 `web/authmu.py`、`web/app.py`
3. `systemctl reload stock-site` → `/api/v1/health`、`/api/v1/session`、老客户端登录回归
4. 观察 `auth_audit` 24h，再开始 M2

## 风险

- 若只部署 `app.py` 不上迁移脚本：启动时 `authmu.init()` 会自建表（`CREATE TABLE IF NOT EXISTS`），不会崩，但 owner 未 bootstrap 前老口令仍可用，属可接受降级。
- 会话表会随登录增长；已做 30 天过期清理，量大时再加定时清。
- 失败锁定按用户名计数，攻击者可对任意用户名刷失败造成该用户被锁（DoS 面）；后续加 IP 维度与指数退避。
