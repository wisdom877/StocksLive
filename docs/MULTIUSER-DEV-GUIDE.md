# 黄杨工作台 · 多用户开发手册（M2 施工版）

> 配套《MULTIUSER-DESIGN.md》。本手册面向动手改 `store.py` / `app.py` 的人，按顺序执行即可。
> 纪律：不直推 main、不直改线上 static；先落 `feat|fix/<编号>-<模块>-<摘要>` 分支自验证，04:00 前并 main，02 从 main HEAD 出包。

## 1. 环境与开工检查

```bash
cd /path/to/repo/native/repo/wt-mu          # feat/16-multiuser 工作树
git log --oneline -3                          # 应看到 7c91139 / 2fe4e52
python3 -c "import fastapi, uvicorn, paramiko" # 依赖齐全
cp stock-site/data/stock.db web/data/         # 本地调试库（web/data 已 gitignore）
```

本地起服务（必须换个端口，别占线上）：

```bash
cd web && STOCK_SITE_PASSWORD=DevPass123 \
  python3 -m uvicorn app:app --host 127.0.0.1 --port 8125
```

注意：cookie 的 `Path=/stocks`，本地根路径 curl 不会自动带 cookie；测试时直接取 `Set-Cookie` 的 `mu.…` 值手工加 `-b "sk=…"`。

## 2. 代码地图

| 文件 | 职责 | 改动注意 |
|---|---|---|
| `web/app.py`（4115 行） | 路由 171 个、鉴权 133 处、中间件 | 动鉴权只改 `is_authed` / `current_uid` 两处入口 |
| `web/authmu.py`（约 340 行） | users/sessions/锁定/审计 | 新增能力优先加在这里，别塞 app.py |
| `web/store.py`（4291 行 / 199 函数 / 364 SQL） | 全部数据访问 | M2 主战场，按表逐段改 |
| `web/scripts/migrate_multiuser.py` | expand 迁移 | 改动后必须重跑副本验证 |
| `static/*.js`（11 个，958 顶层声明） | 前端 | 切号逻辑集中在 401 处理点（`app-base.js:525` 一带） |

## 3. M2 施工范式（核心）

### 3.1 传递 uid 的唯一方式：contextvar，不要改 199 个函数签名

```python
# store.py 顶部
_CURRENT_UID = contextvars.ContextVar("uid", default="u0001")

def set_uid(uid: str) -> None:      # 中间件里调用
    _CURRENT_UID.set(uid or "u0001")

def uid() -> str:
    return _CURRENT_UID.get()
```

`app.py` 中间件解析出 uid 后：`store.set_uid(request.state.uid or "u0001")`。

### 3.2 SQL 改写三条规则

1. **读**：`SELECT ... FROM t WHERE ...` 追加 `AND user_id=?`，参数用 `uid()`；有 `ORDER BY ... LIMIT` 的，`user_id` 条件必须落在 WHERE 内、不能靠外层过滤。
2. **写**：`INSERT` 显式补 `user_id` 列；`UPDATE/DELETE` 必须带 `AND user_id=?`，否则会跨账号改数据——这是最危险的一类。
3. **唯一约束冲突**：`stocks.code`、`tag_marks(tag,code)` 等已重建为含 `user_id` 的复合约束；新代码不要假设 `code` 全局唯一。

### 3.3 五类函数模板

```python
# 读列表
sql = "SELECT * FROM notes WHERE deleted=0 AND user_id=?"
args = [uid()]
# 读单条
row = c.execute("SELECT * FROM stocks WHERE code=? AND user_id=?", (code, uid())).fetchone()
# 插入
c.execute("INSERT INTO notes(...,user_id) VALUES(...,?)", (..., uid()))
# 更新（防越权）
c.execute("UPDATE notes SET content=? WHERE id=? AND user_id=?", (content, nid, uid()))
# 删除（防越权）
c.execute("DELETE FROM stocks WHERE code=? AND user_id=?", (code, uid()))
```

### 3.4 跨账号不可见的“硬判据”

同一 SQL 分别以 `uid=u0001` 与 `uid=u0002` 执行，结果集必须不同且各自只含自己的行；不允许靠前端过滤、不允许靠 `code` 全局唯一“碰巧隔离”。

## 4. 逐表施工清单

### 4.1 23 张私有表（加列后需改写读写）

| 表 | 主要函数（store.py） | 风险点 |
|---|---|---|
| `stocks` | `list_stocks / get_stock / upsert_stock / set_bucket / delete_stock` | `code` 曾全局唯一，重建后按 `(uid,code)` |
| `groups` | `list_groups / create_group / update_group / delete_group` | 删除分组会级联置空 stocks.group_id |
| `notes` | `list_notes / add_note / update_note / delete_note` | 标签过滤在 Python 层做，注意先按 uid 收窄 |
| `reports / report_reads / report_sections` | `sync_reports / list_reports / mark_read` | 报告是文件同步来的，需决定“公共还是私有”（建议：报告公共，已读状态私有） |
| `stock_flags / stock_flag_tomb` | `flag_*` 系列 | 全局扫描逻辑会写所有用户，需按 uid 复制或共享 |
| `alerts / alert_events` | `list_alerts / add_alert / mark_events_read` | 监控线程按 uid 遍历，通知归 09 席 |
| `news_tomb` | `tomb_news` | `hash` 唯一改为 `(uid,hash)` |
| `trash` | `purge_trash` | 回收站按 uid 隔离，过期清理按 uid 统计 |
| `tag_marks / digest_marks` | `tag_marks / set_tag_mark / digest_marks` | 复合 PK 已重建 |
| `work_types / work_tasks` | `work_*` | 工作台按人隔离 |
| `focus_modes / focus_steps / focus_step_done / focus_runs` | `focus_*` | `focus_step_done` 复合 PK 已重建 |
| `shift_types / shift_rosters / shift_overrides` | `shift_*` | 排班涉及多人，P2 再上租户维度 |

> 落地节奏建议：`notes → stocks → groups → alerts` 先打通（覆盖面最大、验证最快），再推 `reports/work/focus/shift`，最后 `tomb/trash/flag`。

### 4.2 公共表（不加 user_id）

`news / news_digest / stock_live_news / meta / qdi_fund / qdi_day / sqlite_sequence`——行情与要闻全站共享，避免重复抓取。任何“按人过滤 news”的需求都要先问：这是要闻还是个人收藏？收藏走 `digest_marks / tag_marks`。

## 5. 十个已知陷阱

1. `is_authed` 不认 `request.state.uid` → 新会话全站 401（已修，别再回退）。
2. cookie `Path=/stocks`，本地根路径测试拿不到 cookie。
3. `select *` 含新增 `user_id` 会让迁移哈希误判；校验必须按**原列投影**、行序无关。
4. 迁移后 `stocks.code` 不再全局唯一，任何 `WHERE code=?` 的老代码都要补 uid。
5. `INSERT ... ON CONFLICT(code)` 类语句在重建后必须改成 `ON CONFLICT(user_id,code)`。
6. 报告同步 `sync_reports` 是文件驱动，别在里面按 uid 循环写 23 次。
7. 前端 958 个顶层声明共享作用域，切号不 reload 必留残留。
8. 401 单点处理在 `app-base.js:525`，改切号逻辑只动这一处。
9. 迁移脚本 `--apply` 会短暂写锁，选低峰；`reload` 优先于 `restart`。
10. `appkey` 是 APK 内嵌长期凭证，改鉴权时不能顺手废掉 `?k=` 通道，否则旧包全掉线。

## 6. 测试手册

最小用例集（每条都要能在本地 8125 复现）：

| # | 用例 | 期望 |
|---|---|---|
| 1 | 旧客户端 `{"password":...}` 登录 | 200，`uid=u0001` |
| 2 | `X-App-Key` / `?k=` 访问 `/api/v1/groups` | 200 |
| 3 | 建 alice → 登录 → `/session` | 200，`username=alice` |
| 4 | alice 访问 `/api/v1/groups` | 200 |
| 5 | 无 cookie 访问 `/api/v1/groups` | 401 |
| 6 | alice 建用户 | 403 |
| 7 | 5 次错口令后正确口令 | 401，审计 `locked` |
| 8 | 登出后旧 cookie | 401 |
| 9 | alice 建 1 条笔记 → owner 查 | 查不到（M2 后） |
| 10 | owner 建 1 只股票 → alice 查 | 查不到（M2 后） |

pytest 骨架：

```python
# web/tests/test_multiuser.py
import os, tempfile, importlib
def test_isolation(tmp_path, monkeypatch):
    monkeypatch.setattr("store.DB_PATH", tmp_path / "t.db")
    import store, authmu
    store.init(); authmu.init()
    ...  # 用 store.set_uid 切换身份，直接断言 SQL 层结果
```

回归红线：任何改动后重跑 1–8 条，必须全绿才能提交。

## 7. 迁移 runbook（上线当天照抄）

```bash
# 0) 停写窗口确认（低峰），记录回滚点
cp /www/wwwroot/stock-site/data/stock.db \
   /www/wwwroot/stock-site/data/stock.db.bak-$(date +%Y%m%d%H%M)
sqlite3 .../stock.db "PRAGMA integrity_check;"          # 期望 ok

# 1) 上传脚本到 /tmp（不覆盖线上脚本），校验
md5sum /tmp/migrate_multiuser.py                        # ec2f16a7883f2c52f77aebd034a00d14

# 2) 预演
python3 /tmp/migrate_multiuser.py --db .../stock.db --dry-run
# 判据：23/23 表哈希一致计划、10 表重建 DDL、外键 0 违规

# 3) 执行
python3 /tmp/migrate_multiuser.py --db .../stock.db --apply
# 实测 0.14s，自动生成 <db>.mu-backup-<ts>

# 4) 校验
sqlite3 .../stock.db "PRAGMA foreign_key_check;"          # 空
# 索引 18/18、行数与内容哈希比对

# 5) 部署代码 + 重启
systemctl reload stock-site || systemctl restart stock-site

# 6) 健康
curl -s https://api.wisdomhqq.top/stocks/api/v1/assetver
curl -s -o /dev/null -w '%{http_code}\n' https://api.wisdomhqq.top/stocks/
# 再用旧口令登录一次，确认老客户端路径没断
```

回滚：停服 → `cp <db>.bak-<ts> <db>`（连同 `-wal/-shm`）→ 重启 → 复核哈希。

## 8. 上线 checklist

- [ ] 分支已并 main，02 从 main HEAD 出包（本席不出包）
- [ ] 迁移脚本 md5 与文档一致
- [ ] 备份文件存在且 `integrity_check=ok`
- [ ] `users/sessions` 表已建，`u0001` owner 已 bootstrap
- [ ] 旧口令、`appkey`、`?k=`、Bearer 四条旧通道回归通过
- [ ] `/api/v1/session` 返回 `uid/username`
- [ ] 观察 `auth_audit` 24h 无异常登录暴涨
- [ ] 台账写入：时间/动作/文件/版本/部署状态/证据

## 9. 排障速查

| 现象 | 先查 |
|---|---|
| 登录后立刻 401 | `is_authed` 是否认 `request.state.uid`；cookie 路径 |
| 所有账号看到同一份数据 | M2 未完成；查 SQL 是否漏 `user_id` |
| 大量 `detail=locked` | 有人在刷某个用户名；看 `auth_audit` 的 IP |
| 迁移后唯一约束报错 | 复合约束是否生效；`stocks.code` 老代码 |
| 改密后仍登录不了 | 是否清了 `auth_fail`；`must_change` 是否只做提示 |
| 会话表暴涨 | 30 天清理是否在跑；是否有客户端循环取 token |

## 10. 交接与待办

- 待派工：通知多用户化（09 席）——`devices(uid, channel, endpoint, secret)` + 事件按 `alerts.user_id` 路由。
- 待决策：报告（reports）公共还是私有；建议公共，已读状态私有。
- 待建：`pytest` 用例集纳入 CI；当前是手工端到端。
- 待补：登录限流（5 次/分钟/IP）、审计看板、邀请码。
