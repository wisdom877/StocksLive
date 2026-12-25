# APNs 远程推送开通步骤（F7）

代码侧已就绪：`App/PushManager.swift`（注册、拿 device token、上报服务器、收推送）、
`tools/apns_push.py`（服务器发推送）。**默认不启用**——下面老大手动步骤做完、
集成方把接入点接上之后才生效。没开通前 App 行为和现在完全一样。

## 一、老大手动步骤（Apple 开发者后台，约 10 分钟）

1. 打开 https://developer.apple.com/account → Certificates, Identifiers & Profiles
   → Identifiers，选 `top.wisdomhqq.stocks`（iPad HD 版 `top.wisdomhqq.stocks.hd` 同样做一遍）。
2. 勾选 **Push Notifications** capability，Save。
   （如果提示要重新生成 provisioning profile，选确认；Xcode 自动签名会自己更新。）
3. 建 .p8 密钥：左侧 Keys → ＋ → 名字随便（如 `StocksLive APNs`）
   → 勾 **Apple Push Notifications service (APNs)** → Continue → Register。
4. **下载 .p8 文件（只能下一次，丢了只能重建）**，记下页面上的 **Key ID**（10 位）。
   Team ID 在后台右上角账号名下（10 位）。
5. .p8 文件放服务器安全目录（如 `/etc/stockslive/AuthKey_XXXXXXXXXX.p8`，权限 600），
   **不要进 git、不要发聊天**。

## 二、代码接入（集成方做，本次未改这些文件）

1. `App/StocksLive.entitlements` 加（Xcode 勾 Push capability 时也会自动加，
   XcodeGen 工程手写这一项即可；development/production 由签名 profile 决定，
   自动签名下写 `development`，Archive 时 Xcode 会按 profile 改成 production）：

   ```xml
   <key>aps-environment</key>
   <string>development</string>
   ```

2. `App/AppDelegate.swift`：
   - `didFinishLaunchingWithOptions` 里调 `PushManager.shared.start()`；
   - 新增三个转发回调：

     ```swift
     func application(_ application: UIApplication,
                      didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
         PushManager.shared.didRegister(deviceToken: deviceToken)
     }
     func application(_ application: UIApplication,
                      didFailToRegisterForRemoteNotificationsWithError error: Error) {
         PushManager.shared.didFailToRegister(error: error)
     }
     func application(_ application: UIApplication,
                      didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                      fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
         PushManager.shared.didReceiveRemoteNotification(userInfo: userInfo,
                                                         fetchCompletionHandler: completionHandler)
     }
     ```

   - 若要用静默推送（content-available 唤醒刷新），`Info.plist` 的
     `UIBackgroundModes` 还要加 `remote-notification`；只发可见通知不需要。

3. 服务器实现 token 上报接口（stock-site 新增）：
   `POST /stocks/api/v1/push/token`，Bearer 鉴权（现有 session token），
   body `{"token","platform":"ios","bundleId","environment"}`，
   按 `(user, token)` upsert 存表；发推送回 `BadDeviceToken`/`Unregistered` 时删行。
   App 侧上报失败会置 `push.tokenUploadPending`，下次启动自动重试，
   登录成功后也可调 `PushManager.shared.retryPendingUpload()`。

## 三、服务器环境变量与发推送

```bash
export APNS_TEAM_ID=你的TeamID
export APNS_KEY_ID=你的KeyID
export APNS_KEY_PATH=/etc/stockslive/AuthKey_XXXXXXXXXX.p8
export APNS_BUNDLE_ID=top.wisdomhqq.stocks
pip install 'PyJWT[crypto]' 'httpx[http2]'   # 没有 httpx 时脚本回退系统 curl
```

测试（先 dry-run 看请求长什么样，不真发）：

```bash
python3 tools/apns_push.py --dry-run --env sandbox \
  --token <deviceToken> --title "测试" --body "APNs 通了"
```

真发。**环境别搞混**：Xcode 直装包 = `sandbox`，TestFlight/App Store 包 = `production`，
发错回 `BadDeviceToken`。App 上报的 `environment` 字段就是给服务器区分用的
（DEBUG 构建报 sandbox，其余 production）。

```bash
# Xcode 直装的包
python3 tools/apns_push.py --env sandbox --token <deviceToken> \
  --title "到点提醒" --body "开盘了" --category WK_ALARM --thread-id wk-alarm \
  --data id=<任务id>
# TestFlight 包把 --env 换成 production
```

`--category WK_ALARM` 让远程推送也带「知道了 / 10分钟后」按钮（F4），
`--data id=...` 让点开通知能跳到对应提醒。

## 四、排障速查

| 现象 | 原因 |
|---|---|
| App 里 `push.lastError` 有 "no valid aps-environment entitlement" | entitlements 没加 aps-environment，或 profile 没带 Push 能力，重新签名 |
| 脚本回 `BadDeviceToken` | sandbox/production 发反了，或 token 已失效（删库里那行） |
| 脚本回 `InvalidProviderToken` | Team ID / Key ID / .p8 不是同一套 |
| 脚本回 `TooManyProviderTokenUpdates` | JWT 换太勤；脚本已缓存 50 分钟，等几分钟再发 |
| 通知到了但没按钮 | 没带 `--category WK_ALARM`，或 App 还没注册 category（F4 接入点） |
| 模拟器收不到 | APNs 必须真机（iOS 16+ 模拟器部分支持，别依赖） |
