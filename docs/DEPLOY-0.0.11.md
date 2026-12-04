# 0.0.11 上线记录 · 账号页面级权限 + 管理面板重做

时间：2026-12-04 21:00 CST
站点：https://api.wisdomhqq.top/stocks/（106.53.132.252，systemd `stock-site`）

## 1. 需求

1. 管理面板不能只有「启用 / 删除」，要能给每个账号单独开关 **行情页面**、**新闻页面**。
2. 开关权限不能把表与表之间的关联切断，导致数据连接不通、连锁报错。
3. 面板在 **手机包 / HD 包 / 网页版** 三端重做、润色。

## 2. 改动

### 后端

- `web/authmu.py`：`users` 新增 `perm_quotes`、`perm_news`（`INTEGER NOT NULL DEFAULT 1`）；`init()` 用 `PRAGMA table_info` 判断后 `ALTER TABLE` 补列，老库无损升级；新增 `PERM_KEYS`、`perms(uid)`（主人恒全开）、`set_perm(uid,key,value)`（拒绝关主人的权限，写审计）。
- `web/app.py`：`/me`、登录、`/boot` 返回 `perms`；`PATCH /users/{uid}` 支持 `{"perm":"quotes","value":0}`；中间件加 `_need_perm(path)` 守卫。

守卫边界（关键设计，防连锁）：

| 关闭的权限 | 被拦（纯展示取数，403 `perm_x`） | 一律放通（共用输入/骨架，避免连锁） |
| --- | --- | --- |
| 行情 | `/quotes` `/board` `/market` `/quote/*` `/kline` `/rank` `/heat` `/trend` `/global-markets` `/dashboard` `/watch/*` `/price-alerts` `/chip/*` `/fundflow/*` `/profile/*` `/etf/*` `/fund/*` `/funds` `/keylevels` | `/boot` `/stocks` `/tags` `/search` `/calendar` `/work/*` `/notes` `/me` |
| 新闻 | `/news` `/feed` `/hot` `/live-news` `/etf/news/*` `*/news` | 同上 |

### 前端

- 账号面板改「列表 → 详情」两级：列表项 = 首字母头像 + 名字 + 副行（主人/成员 · 在用/已停用 · 行情 · 新闻）；详情 = 两枚 iOS 开关（`aria-pressed`）、停用/启用、两段式删除、返回列表。
- `applyPerms()`：隐藏对应页签、行情关闭且当前在行情页时切到「工作」、新闻关闭时收起资讯弹层、按 `data-perm` 隐藏更多面板里依赖行情的三行（提醒中心、数据健康、K 线自检）；页签不足三枚时 `.tabbar.few` 放宽，避免单格悬浮。
- 开关改完即时刷新副行文案；缓存键升 `astock.boot.v2`，缓存分支也走 `applyPerms`，避免半旧状态。

## 3. 三端

手机包、HD 包、网页版都加载同一份远端 `static/`（WKWebView 无本地打包差异），纯前端 + Python 改动 → **部署即生效，未改 Swift 壳，未出 ipa**。三端本轮共同排查项：确认删除、开关点击、受限账号落页、页签隐藏、更多面板裁剪。

## 4. 验证矩阵（线上实测）

| 项 | 命令/操作 | 结果 |
| --- | --- | --- |
| 版本一致 | `health` | `ver=0.0.11` |
| 库迁移 | `PRAGMA table_info(users)` | 含 `perm_quotes`/`perm_news`，默认 1 |
| 行情关 | 受限号 `GET /quotes` | 403 |
| 新闻留开 | 同号 `GET /news` | 200 |
| 新闻关 | 同号 `GET /news`、`/feed` | 403 |
| 日历不受牵连 | 同号 `GET /calendar` | 200 |
| 共用输入不受牵连 | 同号 `/boot` `/tags` `/notes` | 200 |
| 放回权限 | `PATCH perm=1` 后 `GET /quotes` | 200 |
| 主人不受限 | owner `GET /quotes` | 200 |
| 面板视觉 | owner 登录 | 三页签齐全，列表副行正确 |
| 受限落页 | zz11 两权限全关登录 | 只剩「工作」并停在工作页 |
| 更多面板裁剪 | 同上 | 提醒中心/数据健康/K线自检已隐藏 |
| 两段式删除 | 线上 zz11 两次点删 | 首次变「确认删除」，二次删除成功，重登 401 |

## 5. 回滚

- 备份：`/root/bk-mu-20261204-2058-v11/`（`app.py`、`authmu.py`、`VERSION`、`static/` 四件、`stock.db` 副本）。
- 库新增两列可保留（默认 1，不改变旧行为），无需回退结构。

## 6. 未做 / 遗留

- 新闻关闭时，顶栏「日程」弹层仍会试探 `/news` 被 403（不阻断，仅控制台一条），后续可做降级占位。
- 字段级权限（只看某只票）、`news_hidden`、通知 per-uid 仍归 0.1.0。
- 编号：按 16 表 A29 裁定，版本号由 02 / 项目经理签发，本轮自升的 0.0.11 待追认或改号。
