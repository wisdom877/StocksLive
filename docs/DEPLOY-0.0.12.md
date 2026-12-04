# 0.0.12 上线记录 · 每账号独立 DeepSeek Key + 本地规则兜底

时间：2026-12-04 21:45 CST
站点：https://api.wisdomhqq.top/stocks/

## 1. 需求

1. DeepSeek Key 不能全站共用一个（一人配、全员花）。
2. 每个账号有自己的 Key 管理入口。
3. 没配 Key 时不能报错挡路：走固定脚本提关键字/关键信息；配了才走 AI。

## 2. 改动

### 数据

- 新表 `ai_keys(uid PRIMARY KEY, key, model, updated_at)`；Key 只按账号存，接口只回掩码。
- 老库迁移：启动时把原 `data/ai.json` 的公共 Key **一次性划给主人**，之后不再当共享 Key。

### 接口

| 接口 | 行为 |
| --- | --- |
| `GET /ai/config` | 只回本账号：`configured / hint(掩码) / model / uid / username` |
| `POST /ai/config` | 只写本账号；`key` 留空=只改模型，`clear:true` 清本账号 |
| `GET /ai/balance` | 用本账号 Key 查；没配 → 400「这个账号还没配」 |
| `POST /ai/note` | 有 Key 走模型；无 Key → **本地规则整理** |
| `POST /work/ai-filter` | 有 Key 走模型；无 Key → 规则拆 `weeks/metric/q` |
| `POST /ai/exec` | 无 Key → 400「AI 改数据要自己的 Key，手动改不受影响」 |

### 本地规则（不联网、不花钱）

- 整理：`#标签` > 常用标签命中 > 持仓/关注名 → 标签（宁缺勿滥，切不出半句就留空）；「明天/下周/记得」→ plan，「做完/上线了」→ done，「复盘/总结」→ review；正文原样；提醒句进 memo；正文里的 6 位代码或持仓名 → `stock_code`。
- 筛选：半年/季度/四周 → 26/13/4 周；批注|分析|工时|场次|任务|专注 → metric；「关于 X 的批注」→ `q=X`。

### 前端

- AI 面板顶部写明「这个 Key 只属于当前账号 · 只花自己的额度」，副标题显示本账号掩码；未配时显示「未配 Key」并不再查余额。
- 更多面板副标题：「DeepSeek · 本账号 sk-xx…xxxx」/「未配 · 走本地规则」。
- 账号详情新增「AI 助手 已配自己的 Key / 未配 · 记录用本地规则」。

## 3. 验证（线上实测）

| 项 | 结果 |
| --- | --- |
| owner 继承老 Key | `sk-3e…a954`，余额 4.80 元 |
| 成员 zz12 未配 | `configured:false`；`/ai/note` 返回 `local:true`；`/ai/exec` 400；`/ai/balance` 400 |
| 成员自配 Key | 成员写 `sk-zz…3456` 后 owner 仍 `sk-3e…a954`（互不影响） |
| 本地整理 | 「今天复盘：追高了，明天不许再追 #纪律」→ stage=review、tags=[纪律] |
| 本地筛选 | 「近半年关于健身的批注」→ 26 周 / mark / q=健身 |
| 三端 | 手机包、HD 包、网页版同一份远端静态；无 Swift 改动，未出 ipa |

## 4. 事故与修正（必须记录）

部署 0.0.12 时上传的是 rebase 前的 `app.py`，**把 07 席 21:04 刚补回的 `/api/v1/release`、`/dl` 覆盖成 404**（与 0.0.9 同类问题）。发现后 6 分钟内用仓库版（已含 release 接口）重传并重启，复核 `/api/v1/release` 返回 200、`health.ver=0.0.12`。教训：覆盖部署前先 `git pull --rebase`，上传只认仓库工作树里的文件。

## 5. 回滚

- 备份：`/root/bk-mu-20261204-2135-v12/`（app.py、authmu.py、VERSION、static 三件、stock.db 副本）。
- 库新增 `ai_keys` 表可保留（空表无副作用）。

## 6. 未做

- 本地规则只做归类/提词/拆筛选参数，不做自然语言对话与改库；这两项仍必须有 Key。
- 字段级权限、`news_hidden`、通知 per-uid 仍归 0.1.0。
- 编号仍按 16 表 A29 裁定归 02 / 项目经理签发，本轮自升的 0.0.12 待追认或改号。
