import Foundation
import Security

/// 工作页小组件（安排 / 专注 / 班表）与 App 自动配对共用的服务端接口层。
///
/// Shared 同时编进 app / widget / HD 三个 target，所以这里只依赖 Foundation，
/// 不碰 UIKit / WidgetKit / WebKit。两边共用的约定集中放这里，避免 key 和
/// 端点在小组件与 App 两处各写一份、日后改一处漏一处：
///
/// - App Group suite `group.top.wisdomhqq.stocks`
/// - 设备 token key `widget.deviceToken`（值是服务端发的 `dt.` token）
/// - 工作页数据缓存 key `widget.workCache`（原始 JSON Data）+ `widget.workCacheAt`（epoch 秒）
/// - 接口基址 `https://api.wisdomhqq.top/stocks/api/v1`
///   - GET  /widget/work            Bearer dt token，返回工作页三 tab 数据
///   - POST /devices/pair-code      带登录 cookie `sk`，返回一次性配对码
///   - POST /devices/redeem         {code, device_name}，返回 dt token
///
/// pair-code / redeem 的返回字段名服务端未在契约里写死，这里容错解析：
/// code 取 code / pair_code / pairCode，token 取 token / device_token /
/// deviceToken / dt，顶层没有就再看一层 data 子对象。
enum WidgetWorkAPI {
    /// 正式 App Group（开发者后台注册、两个 App ID 都勾选的那个）。
    static let declaredSuiteName = "group.top.wisdomhqq.stocks"

    /// 实际生效的共享 suite。正规签名（开发者证书 + 描述文件带 App Group）
    /// 就是 declaredSuiteName；AltStore/SideStore 重签时会把 group 重映射为
    /// `<declared>.<TEAMID>` 并把实际授予的 id 写进 app 与每个 appex 的
    /// Info.plist `ALTAppGroups`，运行时优先读它——写死 declared 的话
    /// 重签后 app 与扩展各写各的容器，小组件永远没数据（b3-b5 的真因之一）。
    static var suiteName: String {
        if let granted = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String],
           let first = granted.first(where: { !$0.isEmpty }) {
            return first
        }
        return declaredSuiteName
    }
    static let tokenKey = "widget.deviceToken"
    static let cacheKey = "widget.workCache"
    static let cacheAtKey = "widget.workCacheAt"

    private static let base = "https://api.wisdomhqq.top/stocks/api/v1"

    /// App Group 的共享 defaults；entitlement 没配好时为 nil，调用方各自降级。
    static var groupDefaults: UserDefaults? {
        UserDefaults(suiteName: suiteName)
    }

    struct Response {
        let status: Int
        let data: Data
    }

    /// 8 秒超时、不等网络恢复：小组件时间线刷新有系统时限，拖久了整条被丢弃。
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 5
        config.timeoutIntervalForResource = 5
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()


    // MARK: - 共享钥匙串（LC 签名通道）

    /// LC 通配签会换掉 App Group（随机组、无 ALTAppGroups），但两边
    /// keychain-access-groups 都是 `<TeamID>.*` 通配相同。token 改存共享
    /// 钥匙串：写时不指定 access group（落默认组 `<TeamID>.<bundle>`），
    /// 读时不指定 group 搜索全部有权组——通配覆盖对方默认组，两边互通。
    /// 正规签则靠 entitlements 里声明的共享组同样互通。缓存体积大不进
    /// 钥匙串，扩展拿到 token 自己拉数据、缓存各存 defaults。
    private static let keychainService = "top.wisdomhqq.stocks.widget"
    private static let keychainAccount = "widget.deviceToken"

    private static var keychainQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: keychainService,
         kSecAttrAccount as String: keychainAccount]
    }

    static func saveTokenToKeychain(_ token: String) {
        var query = keychainQuery
        let data = Data(token.utf8)
        let status = SecItemUpdate(query as CFDictionary,
                                   [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            query[kSecValueData as String] = data
            query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            SecItemAdd(query as CFDictionary, nil)
        }
    }

    static func readTokenFromKeychain() -> String? {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data,
              let token = String(data: data, encoding: .utf8),
              !token.isEmpty else { return nil }
        return token
    }

    static func deleteTokenFromKeychain() {
        SecItemDelete(keychainQuery as CFDictionary)
    }

    /// token 统一入口：钥匙串优先（LC 签），App Group 回退（正规签）。
    static func sharedToken() -> String? {
        readTokenFromKeychain()
            ?? groupDefaults?.string(forKey: tokenKey).flatMap { $0.isEmpty ? nil : $0 }
    }

    static func storeSharedToken(_ token: String) {
        saveTokenToKeychain(token)
        groupDefaults?.set(token, forKey: tokenKey)
    }

    static func clearSharedToken() {
        deleteTokenFromKeychain()
        groupDefaults?.removeObject(forKey: tokenKey)
    }

    // MARK: - 接口

    /// 拉工作页数据。成功返回原始 JSON（调用方负责缓存 + 解码），
    /// 401 / 403 表示 token 已失效，调用方据此清 token / 重新配对。
    static func fetchWork(token: String) async -> Response? {
        await request(path: "/widget/work", method: "GET",
                      token: token, cookie: nil, json: nil)
    }

    /// 拉行情速览（指数 + 自选涨跌），token 与工作页共用。
    static func fetchMarket(token: String) async -> Response? {
        await request(path: "/widget/market", method: "GET",
                      token: token, cookie: nil, json: nil)
    }

    /// 用配对码换 dt token。配对码多半一次性，换成功后调用方要把 token 存下来，
    /// 不要每次刷新都拿同一个码去换。
    static func redeem(code: String, deviceName: String) async -> String? {
        guard let resp = await request(path: "/devices/redeem", method: "POST",
                                       token: nil, cookie: nil,
                                       json: ["code": code, "device_name": deviceName]),
              resp.status == 200 else { return nil }
        return extractString(from: resp.data,
                             keys: ["token", "device_token", "deviceToken", "dt"])
    }

    /// 用网页登录 cookie（`sk`）向服务端要一个配对码，App 自动配对走这条，
    /// 老大不用手填。cookie 值只进请求头，绝不落日志。
    static func pairCode(cookie: String) async -> String? {
        guard let resp = await request(path: "/devices/pair-code", method: "POST",
                                       token: nil, cookie: cookie, json: [:]),
              resp.status == 200 else { return nil }
        return extractString(from: resp.data,
                             keys: ["code", "pair_code", "pairCode"])
    }

    /// widget/work 的响应是否可信：HTTP 200 之外还要是 JSON 对象且 ok 不为 false，
    /// 免得把网关错误页之类的东西写进缓存顶掉好数据。
    static func isValidWorkData(_ data: Data) -> Bool {
        guard let obj = try? JSONSerialization.jsonObject(with: data),
              let dict = obj as? [String: Any] else { return false }
        if let ok = dict["ok"] as? Bool, !ok { return false }
        return true
    }

    // MARK: - 缓存

    static func storeCache(_ data: Data, in defaults: UserDefaults) {
        defaults.set(data, forKey: cacheKey)
        defaults.set(Date().timeIntervalSince1970, forKey: cacheAtKey)
    }

    static func readCache(from defaults: UserDefaults) -> (data: Data, at: Date)? {
        guard let data = defaults.data(forKey: cacheKey) else { return nil }
        let epoch = defaults.double(forKey: cacheAtKey)
        return (data, Date(timeIntervalSince1970: epoch))
    }

    // MARK: - 内部

    private static func request(path: String, method: String,
                                token: String?, cookie: String?,
                                json: [String: Any]?) async -> Response? {
        guard let url = URL(string: base + path) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 5
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let cookie, !cookie.isEmpty {
            req.setValue("sk=\(cookie)", forHTTPHeaderField: "Cookie")
        }
        if let json {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: json)
        }
        do {
            let (data, response) = try await session.data(for: req)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            return Response(status: status, data: data)
        } catch {
            return nil
        }
    }

    /// 从 JSON 里按候选 key 顺序取第一个非空字符串；顶层没有再看 data 子对象。
    private static func extractString(from data: Data, keys: [String]) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data),
              let dict = obj as? [String: Any] else { return nil }
        if let ok = dict["ok"] as? Bool, !ok { return nil }
        for source in [dict, dict["data"] as? [String: Any] ?? [:]] {
            for key in keys {
                if let value = source[key] as? String {
                    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty { return trimmed }
                }
            }
        }
        return nil
    }
}
