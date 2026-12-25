# 小组件免配对码：App Group 正规配置

小组件与主 App 靠 App Group 共享容器传 token/缓存，用户不用填任何码。
前提是签名描述文件里带这个 App Group。标识（已写死在代码与 entitlements）：

- 主 App Bundle ID：`top.wisdomhqq.stocks`
- 小组件扩展 Bundle ID：`top.wisdomhqq.stocks.DndLiveWidget`
- App Group：`group.top.wisdomhqq.stocks`

## 开发者后台一次性配置（有开发者证书时）

1. developer.apple.com → Certificates, Identifiers & Profiles → Identifiers：
   - 新建 App Group：Identifiers → + → App Groups，Description 填
     `StocksLive`，Identifier 填 `group.top.wisdomhqq.stocks`。
   - 新建/打开 App ID `top.wisdomhqq.stocks`，勾选 App Groups，
     点 Configure 选中上面的 group，Save。
   - 新建/打开 App ID `top.wisdomhqq.stocks.DndLiveWidget`，同样勾选
     App Groups 并选中同一个 group，Save。
   - 主 App 还用了 HealthKit，App ID 上一并勾选 HealthKit。
2. Profiles：为两个 App ID 各重新生成描述文件（改了能力后旧描述文件
   不带 App Group，必须重生成），下载后双击安装，或让 Xcode 自动管理。
3. 用开发者证书签名出包安装（Xcode 直接 Run / Archive，或把证书与描述
   文件配给签名工具）。装好打开 App 登录一次，小组件自动有数据；
   桌面上旧的小组件删掉重新添加（bundle id 变了，旧组件属于旧 App）。

## 用 AltStore/SideStore 重签时

不用做上面的后台配置：打包脚本已把 entitlements ad-hoc 签进包内，
AltStore/SideStore 会据此给 app 与扩展配共享容器（group 名会被重映射
为 `group.top.wisdomhqq.stocks.<TEAMID>` 并写进 Info.plist 的
`ALTAppGroups`，代码运行时优先读它）。Sideloadly 不支持 App Group
重映射，用它装小组件仍会没数据，换 AltStore/SideStore 或开发者证书签。

## 为什么 b3–b5 一直没数据

两个断点叠加：打包 `CODE_SIGNING_ALLOWED=NO` 产物没有 entitlements
blob，重签工具读不到 App Group 声明、没配共享容器；代码又把 group id
写死成占位 `group.com.example.stocks`，与重签实际授予的 id 对不上。
主 App 一直能拉到数据（服务器日志 200），只是写不进扩展能读的容器。
