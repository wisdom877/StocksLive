# 文档索引

Wisdom（仓库 `StocksLive`）的项目文档按主题归类如下。文件保持原地不移动，以免断开 README、部署脚本与历史记录中的链接；新增文档请在本索引登记分类。

## 部署与发布

- [DEPLOYMENT.md](DEPLOYMENT.md) — 部署手册（服务器 systemd / nginx / HTTPS、数据库备份、deploy2.py、签名），部署以此为准
- [RELEASE-NAMING.md](RELEASE-NAMING.md) — 发布命名规范
- [../BUILD.md](../BUILD.md) — 早期 Live Activity 构建笔记（部分路径已过时，仅作历史参考）

## 上线记录（按版本）

- [DEPLOY-0.0.8.md](DEPLOY-0.0.8.md) — 0.0.8 上线记录（多用户 M1 + M2）
- [DEPLOY-0.0.9.md](DEPLOY-0.0.9.md) — 0.0.9 上线记录（多用户「成品」补齐）
- [DEPLOY-0.0.10-b2-empty-hint.md](DEPLOY-0.0.10-b2-empty-hint.md) — 0.0.10 · b2 上线记录（空态文案按权限分流）
- [DEPLOY-0.0.11.md](DEPLOY-0.0.11.md) — 0.0.11 上线记录（账号页面级权限 + 管理面板重做）
- [DEPLOY-0.0.12.md](DEPLOY-0.0.12.md) — 0.0.12 上线记录（每账号独立 DeepSeek Key + 本地规则兜底）
- [CHANGELOG.md](CHANGELOG.md) — 变更记录

## 原生改造与小组件

- [原生改造文件对照清单.md](原生改造文件对照清单.md) — 原生模式逐文件对照 Web 版的改造清单（改造依据，勿删）
- [NATIVE-CONVERGENCE.md](NATIVE-CONVERGENCE.md) — 双轨收敛路线：网页壳 → 全原生
- [WIDGET-APP-GROUP.md](WIDGET-APP-GROUP.md) — 小组件免配对码：App Group 正规配置
- [APNS-SETUP.md](APNS-SETUP.md) — APNs 远程推送开通步骤

## 多用户系统

- [MULTIUSER-DESIGN.md](MULTIUSER-DESIGN.md) — 多用户系统设计文档
- [MULTIUSER-DEV-GUIDE.md](MULTIUSER-DEV-GUIDE.md) — 多用户开发手册（M2 施工版）
- [MULTIUSER-M1.md](MULTIUSER-M1.md) — M1：身份层
- [MULTIUSER-M2.md](MULTIUSER-M2.md) — M2：数据隔离

## 排障记录

- [AUDIT-3CLIENTS-0.0.10.md](AUDIT-3CLIENTS-0.0.10.md) — 0.0.10 三端排查记录
- [BUGFIX-M2.md](BUGFIX-M2.md) — M2 排障与优化记录

## Web 侧笔记

`web/docs/` 下是 Web 前端/原生评审的过程笔记（PROJECT-BRIEF、A-front、B-native、q_front、q_native），与代码同目录存放，未并入本目录。
