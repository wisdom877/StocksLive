# 0.0.8 上线记录（多用户 M1 + M2）

- 执行席位：16-数据与洞察
- 时间窗：2026-12-04 20:14–20:18（CST）
- 目标：106.53.132.252 / `/www/wwwroot/stock-site` / systemd `stock-site` / 公网 https://api.wisdomhqq.top/stocks/
- 版本：0.0.7 → **0.0.8**（`VERSION` 单一真源，已 patch+1）

## 一、合并策略：三方合并

线上不是 git 仓库，且 `app.py`、`notify.py` 两个文件**领先 origin/main**（曾被直改线上，任何远端分支都没有对应提交）：

- `app.py`：多了 `/api/v1/release` 发布包端点、`health.ver` 读 VERSION。
- `notify.py`：多了「推迟后有效时间 eff（snooze_at 优先）」。

以 `origin/main` 为 base、线上为 ours、`feat/16-multiuser` 为 theirs 做三方合并：`app.py` 零冲突，`notify.py` 一处手工解为
`f"WHERE done = 0 AND {eff} >= ? AND {eff} <= ? AND user_id=? ORDER BY {eff}"`，既保住 snooze 口径又加上 `user_id`。
其余 `store.py / brief.py / qdi.py / quote_service.py` 线上与 main 完全一致（md5 相同），直接取分支版。

## 二、上线文件（线上 md5）

| 文件 | md5 |
|---|---|
| app.py | `6eb91f6bddb476a938a6f6b2f4bd850b` |
| store.py | `ca9bb344d7da38e22a36cadbd070bbe3`（20:20 热修：删资讯只删本人笔记） |
| notify.py | `1406e9970e14576911c88ce886e9b80f`（20:26 热修：推迟窗口按有效时间） |
| brief.py | `de1ba4731e609e28ad09e61a17bb9a3a` |
| qdi.py | `753f7a56a085f06b9ff9198c907be961` |
| quote_service.py | `746be21776236995464e008cad970a52` |
| authmu.py（新增） | `7aeb3a856d9e5f86533dd9e3e9501664` |
| scripts/migrate_multiuser.py（新增） | `b034807c495b15ba74d153ac3c1e66c2` |
| VERSION | `6d71eaef946c41042945339734a4a9e8`（0.0.8） |

## 三、数据迁移（生产库原地）

- 备份：`/root/bk-mu-20261204-201443/`（7 个 .py + VERSION + `stock.db` 全量）；迁移脚本另建 `data/stock.db.mu-backup-20261204-201458`。
- 计划与结果：23 张私有表加 `user_id`/重建约束（11 张重建）+ 新建 `news_read` 并回填 owner 已读 5983 条。
- 校验：**24/24 表行数+内容一致**、外键检查通过、索引 19 条（补建 5 条）、耗时 0.16s。
- 归属硬校验：所有 `user_id` 均为 `u****` 形式，无裸整数（这条校验是本次为「硬编码 1」缺陷新加的）。

## 四、上线后验证

| 项 | 结果 |
|---|---|
| `GET /api/v1/health` | 200，`ver=0.0.8`，`live_at` 持续前进 |
| 公网 `/stocks/`、`/stocks/api/v1/boot` | 200 / 200 |
| 19 个主接口（boot/board/stocks/notes/reports/flags/digest/inbox×2/saved/overview/shift/funds/dca/tags/trash/users/health） | 全 200，零 5xx |
| owner 数据完整性 | 自选 8、笔记 110+、红标 203 行、班次覆盖 37 天、未读 520、收藏 0（迁移前一致） |
| 新账号端到端（线上临时建 `m2check` 后删） | 私有数据全空、boot/board 零 KeyError、班次默认值按本人落、他人数据不可见 |
| 服务日志 | 重启后 0 Traceback；仅上游行情偶发断连告警 |

## 五、本次修掉的缺陷（详见 BUGFIX-M2.md 第 10–13 项）

1. 迁移重建表复制语句硬编码 `SELECT …,1` → owner 数据丢归属（生产库演练才暴露，本地库行数少没触发）。
2. 收藏状态存在公共表 `news.saved` → 账号间收藏互相污染、互相清除、搜索里互相隐藏。
3. 新闻已读状态存在公共表 `news.read_at` → 一个人读完，其他人未读角标归零。
4. 越权删除笔记仍回 `{"ok":true}` → 改为未命中本人行即 404。

## 六、回滚

```bash
cd /www/wwwroot/stock-site
systemctl stop stock-site
cp -p /root/bk-mu-20261204-201443/*.py .          # 恢复 7 个模块
cp -p /root/bk-mu-20261204-201443/VERSION .
cp -p data/stock.db.mu-backup-20261204-201458 data/stock.db   # 恢复迁移前库
systemctl start stock-site
```

## 七、未做 / 风险

- 前端切号 UI、通知设备 per-uid（微信推送仍只投 owner）归 0.0.9（M2.5）。
- `/api/v1/users` 暂无删除/停用账号接口，只能停用（`users.active`）或 SQL 清理；本次自查账号已 SQL 清干净。
- `feat/16-multiuser` 已推 origin（`9ecdee9`），尚未并 main，出包仍走 02 席流程。
- 线上直改的 `release` 端点与 snooze 口径已随本次合并回灌仓库，此后线上不应再直改。
- root 口令曾明文出现，待轮换。

## 八、上线后热修与合流

- 20:20 热修 `store.py` → `ca9bb344d7da38e22a36cadbd070bbe3`：删除资讯不再连带删别人的收藏笔记。
- 20:26 热修 `notify.py` → `1406e9970e14576911c88ce886e9b80f`：通知窗口改按 `CASE WHEN snooze_at > due_at …` 过滤，恢复「晚点提醒」口径（旧口径实测命中 0、新口径命中 1）。
- 20:31 `feat/16-multiuser` 以 `--no-ff` 并入 `origin/main`，合并提交 `e748d84`（零冲突），main 顶即 0.0.8；分支顶 `42138db`。
- 20:30 手动触发一次 `livefeed.refresh` 验证抓取链：`{'added': 1, 'fetched': 1, 'error': None}`，`live_at` 前进到 20:21:57；此前 20:18–20:21 的空档是上游代理断连，非代码问题。
