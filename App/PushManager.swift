import Foundation
import Security
import UIKit
import UserNotifications

/// F7 APNs 远程推送（代码就绪，默认不启用）。
///
/// 启用需要集成方三件事，缺一不可（详见 docs/APNS-SETUP.md）：
/// 1. AppDelegate didFinishLaunching 调 PushManager.shared.start()；
/// 2. AppDelegate 转发三个回调：
///    - application(_:didRegisterForRemoteNotificationsWithDeviceToken:)
///        → PushManager.shared.didRegister(deviceToken:)
///    - application(_:didFailToRegisterForRemoteNotificationsWithError:)
///        → PushManager.shared.didFailToRegister(error:)
///    - application(_:didReceiveRemoteNotification:fetchCompletionHandler:)
///        → PushManager.shared.didReceiveRemoteNotification(userInfo:fetchCompletionHandler:)
/// 3. entitlements 加 aps-environment + 开发者后台开 Push capability（老大手动）。
/// 没做 3 时 register 会走 didFailToRegister，只记录不崩；没做 1 时本文件零副作用。
///
/// token 上报：POST https://api.wisdomhqq.top/stocks/api/v1/push/token
/// body {"token","platform":"ios","bundleId","environment"}，Bearer 取 Keychain
/// （service top.wisdomhqq.stocks.session / account token，与 TokenStore 一致）。
/// 服务端该接口需另行实现（按 token upsert）；失败只置待重试标记，下次 start() 再试。
final class PushManager {
    static let shared = PushManager()
    private init() {}

    /// 收到远程推送时发，userInfo 为 APNs 原始 payload；原生页按需监听。
    static let receivedNote = Notification.Name("push.received")

    private let defaults = UserDefaults.standard
    private enum Key {
        static let deviceToken = "push.deviceToken"
        static let uploadPending = "push.tokenUploadPending"
        static let lastError = "push.lastError"
    }

    private var environment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    // MARK: - 启用（集成方显式调用）

    func start() {
        UNUserNotificationCenter.current()
            .requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, _ in
                guard let self else { return }
                if granted {
                    DispatchQueue.main.async {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                }
                // 上次上报失败的 token 顺手重试（不依赖本次注册回调）
                self.retryPendingUpload()
            }
    }

    // MARK: - AppDelegate 转发

    func didRegister(deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        defaults.set(hex, forKey: Key.deviceToken)
        upload(token: hex)
    }

    func didFailToRegister(error: Error) {
        // 常见原因：entitlements 没 aps-environment / 描述文件没 Push 能力。
        defaults.set(error.localizedDescription, forKey: Key.lastError)
    }

    func didReceiveRemoteNotification(
        userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: Self.receivedNote, object: nil, userInfo: userInfo)
        }
        // 有 aps 内容算新数据；纯静默推送也先报 newData，服务端据此判断送达即可。
        completionHandler(userInfo["aps"] != nil ? .newData : .noData)
    }

    // MARK: - token 上报

    /// 有待重试标记且本地存了 token 时再报一次（start() 与登录成功后都可调）。
    func retryPendingUpload() {
        guard defaults.bool(forKey: Key.uploadPending),
              let hex = defaults.string(forKey: Key.deviceToken), !hex.isEmpty else { return }
        upload(token: hex)
    }

    private func upload(token hex: String) {
        guard let bearer = Self.readSessionToken(), !bearer.isEmpty else {
            // 还没登录：留待重试，登录后调 retryPendingUpload() 或下次 start()
            defaults.set(true, forKey: Key.uploadPending)
            defaults.set("no session token", forKey: Key.lastError)
            return
        }
        guard let url = URL(string: "https://api.wisdomhqq.top/stocks/api/v1/push/token") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        let body: [String: Any] = [
            "token": hex,
            "platform": "ios",
            "bundleId": Bundle.main.bundleIdentifier ?? "top.wisdomhqq.stocks",
            "environment": environment,
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        URLSession.shared.dataTask(with: req) { [weak self] _, resp, error in
            guard let self else { return }
            let code = (resp as? HTTPURLResponse)?.statusCode ?? -1
            if error == nil, (200..<300).contains(code) {
                self.defaults.set(false, forKey: Key.uploadPending)
                self.defaults.removeObject(forKey: Key.lastError)
            } else {
                self.defaults.set(true, forKey: Key.uploadPending)
                self.defaults.set(error?.localizedDescription ?? "HTTP \(code)", forKey: Key.lastError)
            }
        }.resume()
    }

    /// 与 TokenStore 同一 Keychain 条目；这里自带读取，避免 PushManager 依赖 Native 层。
    private static func readSessionToken() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "top.wisdomhqq.stocks.session",
            kSecAttrAccount as String: "token",
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data,
              let s = String(data: data, encoding: .utf8), !s.isEmpty else { return nil }
        return s
    }
}
