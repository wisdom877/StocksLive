import Foundation

/// 原生根时内核里没有常驻的 WebViewController，
/// 点通知要能落到「网页」页那个实例上，所以留一个弱引用路由器。
final class AlarmRouter {
    static let shared = AlarmRouter()
    weak var web: WebViewController?
    private init() {}

    func deliver(_ id: String) {
        DispatchQueue.main.async { [weak self] in
            self?.web?.deliverAlarm(id)
        }
    }
}
