import Foundation
import WebKit
import WidgetKit

/// 工作页小组件的自动配对（零配置通道）。
///
/// 老大打开 App、网页是登录态时，这里悄悄把小组件需要的设备 token 备好：
/// 读 WKWebView 的 `sk` 登录 cookie → POST /devices/pair-code 拿配对码 →
/// POST /devices/redeem 换 dt token → 写进 App Group（widget.deviceToken）→
/// reload 小组件。已有 token 时顺手拉一次 /widget/work 写缓存再 reload，
/// 小组件打开 App 后立刻是新数据。
///
/// 触发点：WebViewController 页面 didFinish、App 回前台（onActive）。
/// 节流：配对 10 分钟内不重复（没登录、拿不到 cookie 时不计入节流，
/// 登录完下一次触发立刻能配）；拉缓存间隔至少 60 秒。
/// 全程静默失败，不打扰老大；cookie / 配对码 / token 绝不落日志。
///
/// 注意：本文件同时编进 HD target（App/ 目录共用），不要引用
/// WebViewController / AppDelegate 等 HD 排除掉的类型。
enum WidgetProvisioner {
    private static let lastPairAttemptKey = "widget.lastPairAttempt"
    private static let lastCacheFetchKey = "widget.lastCacheFetch"
    private static let pairThrottle: TimeInterval = 10 * 60
    private static let cacheThrottle: TimeInterval = 60

    /// 串行化：didFinish 和回前台可能挨着触发，别并发配对出两个 token
    private static var running = false
    private static let lock = NSLock()

    static func kick() {
        lock.lock()
        if running {
            lock.unlock()
            return
        }
        running = true
        lock.unlock()
        Task {
            await run()
            lock.lock()
            running = false
            lock.unlock()
        }
    }

    private static func run() async {
        guard let group = WidgetWorkAPI.groupDefaults else { return }
        let own = UserDefaults.standard
        let now = Date().timeIntervalSince1970

        if let token = group.string(forKey: WidgetWorkAPI.tokenKey), !token.isEmpty {
            // 已有 token：节流内不重复拉；拉到就写缓存 + reload
            guard now - own.double(forKey: lastCacheFetchKey) >= cacheThrottle else { return }
            own.set(now, forKey: lastCacheFetchKey)
            guard let resp = await WidgetWorkAPI.fetchWork(token: token) else { return }
            if resp.status == 200, WidgetWorkAPI.isValidWorkData(resp.data) {
                WidgetWorkAPI.storeCache(resp.data, in: group)
                WidgetCenter.shared.reloadAllTimelines()
                return
            }
            if resp.status == 401 || resp.status == 403 {
                // token 失效：清掉，走下面重新配对（配对节流照常生效，防打转）
                group.removeObject(forKey: WidgetWorkAPI.tokenKey)
            } else {
                return
            }
        }

        // 没有（可用）token：尝试自动配对
        guard now - own.double(forKey: lastPairAttemptKey) >= pairThrottle else { return }
        guard let cookie = await sessionCookie() else {
            // 还没登录 / cookie 不在：不记节流，登录后下一次触发马上能配
            return
        }
        own.set(now, forKey: lastPairAttemptKey)
        guard let code = await WidgetWorkAPI.pairCode(cookie: cookie),
              let token = await WidgetWorkAPI.redeem(code: code, deviceName: "日刊 App")
        else {
            NSLog("WidgetProvisioner: 自动配对未成功，10 分钟后再试")
            return
        }
        group.set(token, forKey: WidgetWorkAPI.tokenKey)
        NSLog("WidgetProvisioner: 小组件已自动配对")
        // 配完立刻拉一份数据写缓存，小组件不用等自己的下一轮刷新
        if let resp = await WidgetWorkAPI.fetchWork(token: token),
           resp.status == 200, WidgetWorkAPI.isValidWorkData(resp.data) {
            WidgetWorkAPI.storeCache(resp.data, in: group)
            own.set(Date().timeIntervalSince1970, forKey: lastCacheFetchKey)
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// 从 WKWebView 的 cookie 仓里找 api.wisdomhqq.top 的 `sk` 登录 cookie。
    /// 网页用的是 WKWebsiteDataStore.default()，这里读同一个仓。
    private static func sessionCookie() async -> String? {
        let store = WKWebsiteDataStore.default().httpCookieStore
        let cookies: [HTTPCookie] = await withCheckedContinuation { continuation in
            store.getAllCookies { continuation.resume(returning: $0) }
        }
        let now = Date()
        let candidates = cookies.filter { cookie in
            cookie.name == "sk"
                && cookie.domain.hasSuffix("wisdomhqq.top")
                && !cookie.value.isEmpty
                && (cookie.expiresDate.map { $0 > now } ?? true)
        }
        // 多个同名时优先域名最具体的（api. 子域优先于父域）
        return candidates.max(by: { $0.domain.count < $1.domain.count })?.value
    }
}
