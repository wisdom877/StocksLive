import Foundation
import UserNotifications

/// F4 到点提醒的通知按钮：知道了 / 10 分钟后。
///
/// 接入点（集成方在 AppDelegate 做，本文件不自启动）：
/// 1. didFinishLaunching 里调 NotificationActions.registerCategories()；
/// 2. userNotificationCenter(_:didReceive:withCompletionHandler:) 里先
///    `if NotificationActions.handle(response: response) { completionHandler(); return }`，
///    再走原有「点开通知进工作台」逻辑（默认点击 actionIdentifier 不是下面两个，
///    handle 返回 false，不影响原流程）。
/// 3. 排通知的一侧（syncAlarms，另一路在改）必须给 content 设
///    categoryIdentifier = NotificationActions.categoryID（"WK_ALARM"），
///    且 userInfo 带 "id"（最好再带 "title"/"body"，snooze 重排时优先用它们，
///    没有就回退到原通知的 title/body）。不设 category 就不会出现按钮。
enum NotificationActions {
    static let categoryID = "WK_ALARM"
    static let ackActionID = "WK_ACK"
    static let snoozeActionID = "WK_SNOOZE"
    /// ack 后发的通知，userInfo["id"] 是提醒 id；原生页可监听用来关卡片/刷新。
    static let ackNote = Notification.Name("alarm.ack")
    static let snoozeSeconds: TimeInterval = 10 * 60

    /// 注册 category。注意 setNotificationCategories 是整体替换：
    /// 以后若新增别的 category，要在这里一并传进去，别在别处单独 set。
    static func registerCategories() {
        let ack = UNNotificationAction(identifier: ackActionID, title: "知道了", options: [])
        let snooze = UNNotificationAction(identifier: snoozeActionID, title: "10分钟后", options: [])
        let category = UNNotificationCategory(
            identifier: categoryID,
            actions: [ack, snooze],
            intentIdentifiers: [],
            options: []
        )
        UNUserNotificationCenter.current().setNotificationCategories([category])
    }

    /// 处理按钮点击。返回 true 表示已消费（ack/snooze），调用方直接 completion；
    /// 返回 false 表示不是我们的按钮（普通点开/划掉），走原逻辑。
    @discardableResult
    static func handle(response: UNNotificationResponse) -> Bool {
        let request = response.notification.request
        let userInfo = request.content.userInfo
        let id = (userInfo["id"] as? String) ?? Self.stripPrefix(request.identifier)

        switch response.actionIdentifier {
        case ackActionID:
            let now = Date().timeIntervalSince1970
            UserDefaults.standard.set(now, forKey: "alarm.ack.\(id)")
            UserDefaults.standard.set(id, forKey: "alarm.lastAckID")
            UserDefaults.standard.set(now, forKey: "alarm.lastAckAt")
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: ackNote, object: nil, userInfo: ["id": id])
            }
            return true

        case snoozeActionID:
            scheduleSnooze(id: id, original: request)
            return true

        default:
            return false
        }
    }

    /// 10 分钟后再响一条同款：identifier "wk-<id>-snooze-<ts>"，
    /// category 同 WK_ALARM（还能再 snooze），userInfo 原样带过去并补 title/body。
    private static func scheduleSnooze(id: String, original: UNNotificationRequest) {
        let src = original.content
        let info = src.userInfo
        let title = (info["title"] as? String) ?? src.title
        let body = (info["body"] as? String) ?? src.body

        let content = UNMutableNotificationContent()
        content.title = title.isEmpty ? "到点提醒" : title
        content.body = body
        content.sound = Bundle.main.url(forResource: "alarm", withExtension: "wav") != nil
            ? UNNotificationSound(named: UNNotificationSoundName("alarm.wav"))
            : .default
        content.categoryIdentifier = categoryID
        content.threadIdentifier = src.threadIdentifier.isEmpty ? "wk-alarm" : src.threadIdentifier
        content.interruptionLevel = .timeSensitive
        var merged = info
        merged["id"] = id
        merged["title"] = content.title
        merged["body"] = content.body
        content.userInfo = merged

        let ts = Int(Date().timeIntervalSince1970)
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: snoozeSeconds, repeats: false)
        let request = UNNotificationRequest(
            identifier: "wk-\(id)-snooze-\(ts)",
            content: content,
            trigger: trigger
        )
        UNUserNotificationCenter.current().add(request) { _ in
            // 排入失败无处上报（用户已离开通知）；下次 syncAlarms 的清单对账不会误删它，
            // 因为它带 wk- 前缀但不在清单里——注意：对账逻辑若按前缀清 stale，
            // 可能把 snooze 条目清掉，集成时需把 "-snooze-" 排除在 stale 清理外。
        }
    }

    private static func stripPrefix(_ identifier: String) -> String {
        identifier.hasPrefix("wk-") ? String(identifier.dropFirst(3)) : identifier
    }
}
