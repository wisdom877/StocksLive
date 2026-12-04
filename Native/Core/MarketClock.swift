import Foundation
import Combine

/// 单一刷新时钟：盘中 15 秒、非交易 60 秒、后台停。
/// 全 App 只有这一个定时器，避免每页各挂一个 1Hz。
@MainActor
final class MarketClock: ObservableObject {
    @Published private(set) var tick: Int = 0

    private var timer: Timer?
    private var isForeground = true

    var interval: TimeInterval = 15

    func start() {
        stop()
        let t = Timer(timeInterval: interval, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.isForeground else { return }
                self.tick &+= 1
            }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    func setForeground(_ on: Bool) {
        isForeground = on
        if on { start() } else { stop() }
    }

    func setInterval(_ v: TimeInterval) {
        guard interval != v else { return }
        interval = v
        if isForeground { start() }
    }
}
