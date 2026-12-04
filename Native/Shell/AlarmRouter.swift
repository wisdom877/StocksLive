import Foundation

/// 通知点击落到原生工作台：不再需要 WebView 参与。
final class AlarmRouter {
    static let shared = AlarmRouter()
    static let alarmNote = Notification.Name("native.alarm")

    private init() {}

    func deliver(_ id: String) {
        DispatchQueue.main.async {
            NotificationCenter.default.post(name: Self.alarmNote, object: nil,
                                            userInfo: ["id": id])
        }
    }
}
