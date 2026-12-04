# 0.0.9 上线记录（多用户「成品」补齐）

签发：总裁「继续排查 bug 并部署上线」「继续做直至输出成品」。
施工与上线：16-数据与洞察。时间：2026-12-04 20:31～20:34（北京时间）。

## 一、这一版解决什么

0.0.8 只做到「后端能分账号」，用户拿不到手：登录页没有账号入口，成员没法改掉初始口令，主人也没法在界面上建第二个账号。
0.0.9 把这条链路补成能用的成品：**登录能选账号 → 主人能管账号 → 成员能自己改密 → 停用/删除立即生效**。

## 二、改动内容

后端（`web/app.py`、`web/authmu.py`）：

- `GET /api/v1/me`：uid、账号名、角色、`must_change`、`owner`。
- `PATCH /api/v1/users/{uid}`：`active` 0/1 启用停用，停用同时吊销该账号全部会话；主人账号不可停用。
- `DELETE /api/v1/users/{uid}`：删身份与会话，个人数据留库（不级联删，避免误删主体数据）；主人账号不可删除。
- `POST /api/v1/password`：改为**任意账号改自己密码**。owner 仍校验 `auth.json` 并同步；普通账号校验原密码，改后吊销旧会话并重发。
- `POST /api/v1/login` 响应新增 `must_change`，前端据此提示首次改密。
- `authmu.must_change()` 新增只读取值。

前端（`static/index.html`、`static/app-base.js`）：

- 登录页加「账号」输入框，主人留空走旧单口令入口，老客户端不受影响。
- 更多面板新增「账号」行：主人显示「点此管理账号」，成员显示「点此切换账号」。
- 账号管理面板：账号列表（主人/管理员/成员、已停用标记）、新建账号表单、停用/启用、删除（二次确认）。
- 静态资源 `?v=` 由后端按文件内容哈希自动生成，JS 改动无需手工 bump。

## 三、上线动作

1. 备份：`/root/bk-mu-20261204-203122-v9/`（app.py、authmu.py、VERSION、static/index.html、static/app-base.js），热修前再覆盖一次为 `.pre-hotfix` 语义的同目录副本。
2. 上传 4 个文件 + VERSION，`chown 1234:1234`，`systemctl restart stock-site`。
3. 版本 `0.0.8 → 0.0.9`，`docs/CHANGELOG.md` 同步。
4. 无 SQL 迁移：本版不新增表、不改表结构，`stock.db` 未触碰。

上线后文件指纹：

| 文件 | md5 |
| --- | --- |
| app.py | `efe1fe5e…`（热修后 `21161ae` 提交版本） |
| authmu.py | `27af32db…`（同上） |
| static/index.html | 见 `md5sum`，含 `id="user"` |
| static/app-base.js | 含 `openAccounts`，18.8 万字符 |

## 四、验证矩阵（本地 + 线上）

本地 `/tmp/deploy`（生产库副本，8126 端口）：

- owner 登录 200、`must_change=0`；新建 dave/frank/eve → 登录 200、`must_change=1`。
- 改密：错原密码 403、正确 200、旧会话随即 401、新密码重登 200。
- 停用 → 登录 401；启用 → 恢复；删除 → 登录 401、账号列表归位。
- 停用/删除主人 → 400「不能停用/删除主人账号」。
- 新账号 `stocks` 0 条、`boot`/`board` 200 无 KeyError；16 个主接口零 5xx；日志零 Traceback。

线上 `https://api.wisdomhqq.top/stocks/`：

- `health` → `ver=0.0.9`；`/` 200 且含账号输入框；`app-base.js` 含 `openAccounts`。
- `me` → `{uid:u0001, username:owner, role:admin, must_change:0, owner:true}`；`users` 仅 owner。
- 冒烟：建 smoke01/smoke02 → 登录带 `must_change=1` → `me` 正确 → 空账号 stocks 0、boot 200 → 改密 200 → 删除 200 → 重登 401。
- owner 数据未受影响：自选 8 只、未读 527 条，与上线前一致。
- 9 个主接口（boot/board/stocks/notes/reports/flags/tags/trash/work/shift）与 3 个带参接口（inbox unread、inbox saved、work/overview）全部 200。

## 五、回滚

```bash
systemctl stop stock-site
cp /root/bk-mu-20261204-203122-v9/{app.py,authmu.py,VERSION} /www/wwwroot/stock-site/
cp /root/bk-mu-20261204-203122-v9/{index.html,app-base.js} /www/wwwroot/stock-site/static/
chown -R 1234:1234 /www/wwwroot/stock-site
systemctl start stock-site
curl -s 'http://127.0.0.1:8100/api/v1/health?k='$(cat /www/wwwroot/stock-site/data/appkey)
```

本版无库结构变更，回滚不需要动 `stock.db`。

## 六、仍未做（已评估、非本版范围）

1. **同一账号的删除仍对所有人生效**：实时资讯删除只写本人 `news_tomb`，但公共表 `news` 那行被真删，别的账号也看不到了。要彻底按用户隐藏需落 `news_hidden(user_id, news_id)` 并在收件箱/时间流/搜索加过滤，排在 0.1.0。
2. **通知设备未按用户分**：微信/设备推送仍只投 owner 设备，`notify_state.json` 是全局文件（task id 全局唯一，暂未串号），归 0.1.0 / 09 席。
3. 账号删除后个人数据留库，暂不提供「彻底清空某账号数据」入口。

## 七、提交与分支

- `c29e322` feat(mu): 账号自助与账号管理面板，0.0.9
- `21161ae` fix(mu): 登录响应带 must_change，前端可提示首次改密
- 分支 `feat/16-multiuser` → 合 `main`（`--no-ff`），零冲突。
