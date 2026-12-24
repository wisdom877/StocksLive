import UIKit
import UserNotifications

/// iPad HD 版专用启动入口。和 iPhone 的 AppDelegate 完全分开编译：
/// iPhone 端仍然只支持竖屏 + 待机横屏，HD 端平时四个方向都可用，
/// 只有进入待机（横屏仪表盘）时才临时请求横屏。
@main
final class HDAppDelegate: UIResponder, UIApplicationDelegate, OrientationControlling, UNUserNotificationCenterDelegate {
    var window: UIWindow?
    private var lockLandscape = false

    func application(_ application: UIApplication,
                     supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        lockLandscape ? .landscape : .all
    }

    func setLandscape(_ on: Bool) {
        guard lockLandscape != on else { return }
        lockLandscape = on
        applyLandscape(on, retry: true)
    }

    private func applyLandscape(_ on: Bool, retry: Bool) {
        DispatchQueue.main.async {
            guard let win = self.window else { return }
            let want: UIInterfaceOrientationMask = on ? .landscape : .all
            win.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
            if let scene = win.windowScene {
                scene.requestGeometryUpdate(.iOS(interfaceOrientations: want)) { _ in }
            } else {
                UIViewController.attemptRotationToDeviceOrientation()
            }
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
        let vc = NativeHost.make()
        window.rootViewController = vc
        window.backgroundColor = .systemBackground
        window.makeKeyAndVisible()
        self.window = window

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

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        // F4：锁屏上点了「知道了 / 10 分钟后」就地处理，不再进 App 弹卡
        if NotificationActions.handle(response: response) {
            completionHandler()
            return
        }
        if let id = response.notification.request.content.userInfo["id"] as? String {
            AlarmRouter.shared.deliver(id)
        }
        completionHandler()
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
