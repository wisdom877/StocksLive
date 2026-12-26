import UIKit
import SwiftUI
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, OrientationControlling, UNUserNotificationCenterDelegate {
    var window: UIWindow?
    private weak var web: WebViewController?
    /// 默认竖屏；待机页打开时切成横屏，退出待机再切回来
    private var lockLandscape = false

    func application(_ application: UIApplication,
                     supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        lockLandscape ? .landscapeRight : .portrait
    }

    /// 网页要切方向（1 横屏 / 0 竖屏）：改掉支持的方向，再让系统真的把界面转过去
    func setLandscape(_ on: Bool) {
        guard lockLandscape != on else { return }
        lockLandscape = on
        // 连打两拍：iOS 16 上有时第一拍 geometry 请求会被正在进行的布局吃掉，第二次才真转
        applyLandscape(on, retry: true)
    }

    private func applyLandscape(_ on: Bool, retry: Bool) {
        DispatchQueue.main.async {
            guard let win = self.window else { return }
            let want: UIInterfaceOrientationMask = on ? .landscapeRight : .portrait
            // 先让系统知道支持的方向变了（iOS 16 起必须），再真的把界面转过去
            if #available(iOS 16.0, *) {
                win.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
                if let scene = win.windowScene {
                    scene.requestGeometryUpdate(.iOS(interfaceOrientations: want)) { _ in }
                    return
                }
            }
            // 没接 Scene（这个壳是 AppDelegate + UIWindow 的老式生命周期）：走设备方向 + 尝试旋转
            UIDevice.current.setValue(on ? UIInterfaceOrientation.landscapeRight.rawValue
                                         : UIInterfaceOrientation.portrait.rawValue,
                                      forKey: "orientation")
            UIViewController.attemptRotationToDeviceOrientation()
            win.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        }
        if retry {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.34) { [weak self] in
                self?.applyLandscape(on, retry: false)
            }
        }
    }

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        // 纯原生一期：默认保留 Web 壳（设计功能完全保留），
        // UserDefaults native.enabled=true 时进原生根视图，二期验收后切换默认。
        UserDefaults.standard.register(defaults: ["native.enabled": false])
        if UserDefaults.standard.bool(forKey: "native.enabled") {
            window.rootViewController = UIHostingController(rootView: NativeRootView())
            window.backgroundColor = .systemBackground
            window.makeKeyAndVisible()
            self.window = window
            let center = UNUserNotificationCenter.current()
            center.delegate = self
            NotificationActions.registerCategories()
            center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
            return true
        }
        let vc = WebViewController()
        window.rootViewController = vc
        window.backgroundColor = .systemBackground
        window.makeKeyAndVisible()
        self.window = window
        self.web = vc

        // 到点提醒走系统通知：锁屏 / App 不在前台也能响，声音用系统提示音
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        NotificationActions.registerCategories()   // F4：知道了 / 10 分钟后
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        // F7 APNs：默认关，老大拿到证书后在设置里打开 push.enabled 再启用（见 docs/APNS-SETUP.md）
        if UserDefaults.standard.bool(forKey: "push.enabled") {
            PushManager.shared.start()
        }
        StandbyBackground.shared.registerIfPossible()               // O7：BGTask 保活替代静音音频
        return true
    }

    /// App 在前台时也把通知弹出来并带声音（网页自己那套只在网页里响）
    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // 前台交给网页自己响铃 + 弹「知道了 / 10 分钟后再提醒」，不再叠一层系统横幅
        completionHandler([])
    }

    /// 点开系统通知：打开 App 并把提醒 id 交给页面，弹那张能关掉提醒的卡
    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        // F4：锁屏上点了「知道了 / 10 分钟后」就地处理，不再进 App 弹卡
        if NotificationActions.handle(response: response) {
            completionHandler()
            return
        }
        if let id = response.notification.request.content.userInfo["id"] as? String {
            // AlarmRouter 已随纯原生删除：提醒 id 直接交 Web 壳（内部 pending+重试）
            if let w = self.web {
                DispatchQueue.main.async { w.deliverAlarm(id) }
            }
        }
        completionHandler()
    }

    /// 深链 stockslive://<页>：通知（Bark url）与小组件共用。
    /// ai=AI 助手创建输入，market=行情（旧链），work?tab=sch|focus|shift=工作页对应 tab，
    /// hold=行情持仓，note/analysis/mark=记录/分析/批注，news=新闻，
    /// agent=77 页，inbox=77 收件箱；也认 stockslive://open?view=<页>。
    /// 页名只认白名单，冷启动时 web 已建好但页面没加载完，WebViewController
    /// 内部存 pending、didFinish 后执行。
    func application(_ app: UIApplication,
                     open url: URL,
                     options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        guard url.scheme?.lowercased() == "stockslive" else { return false }
        guard let w = self.web else { return false }
        let comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
        var host = url.host?.lowercased() ?? ""
        if host == "open" || host == "view" {
            host = comps?.queryItems?.first(where: { $0.name == "view" })?.value?.lowercased() ?? ""
        }
        switch host {
        case "ai":
            w.openDeepLink(.ai)
            return true
        case "market":
            w.openDeepLink(.market)
            return true
        case "work":
            let tab = comps?.queryItems?.first(where: { $0.name == "tab" })?.value ?? "sch"
            w.openDeepLink(.work(tab))
            return true
        case "hold", "note", "analysis", "mark", "news", "agent", "inbox":
            w.openDeepLink(.page(host))
            return true
        default:
            return false
        }
    }

    // F7 APNs 回调转发（PushManager 内部存 token 并上报服务端）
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
        PushManager.shared.didReceiveRemoteNotification(userInfo: userInfo, fetchCompletionHandler: completionHandler)
    }
}
