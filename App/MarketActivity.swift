import Foundation
import ActivityKit

/// F8 灵动岛 / 锁屏交易时段行情。
///
/// 复用现有 DndActivityAttributes（kind = "market"），渲染走
/// Widget/DndLiveWidget.swift 的同一套锁屏卡 / 灵动岛布局：
/// 大字 = 指数点位，副行 = 涨跌幅 · 时刻，角标 = 指数名，tone 涨红跌绿。
/// 不带 endAt / progress，卡上不画倒计时和进度条。
///
/// 克制原则：已有 market activity 只 update 不重建；点位和涨跌幅
/// 都没变就不发 update（行情 15 秒一刷，免得白烧频繁更新预算），
/// 但超过 10 分钟没发过会补发一次，把 staleDate 往后推。
/// 非交易时段直接 end 已有的 market activity，不新建。
///
/// 本文件在 App/ 下，HD target 也会编到：iPad 上
/// areActivitiesEnabled 为 false，入口直接返回，无副作用。
@MainActor
enum MarketActivity {

    /// 上次真正发出去的内容签名与时刻，用于去重。
    private static var lastSentKey: String?
    private static var lastSentAt: Date?

    /// 交易时段内启动 / 更新，非交易时段结束。
    /// price 为 nil（行情还没到）时不新建，已有的也不动，等下一次 load。
    static func startOrUpdate(indexName: String, price: Double?, pct: Double?) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let running = Activity<DndActivityAttributes>.activities
            .filter { $0.attributes.kind == "market" }

        guard isTradingTime() else {
            if !running.isEmpty { end(running) }
            return
        }
        guard let price else { return }

        let name = indexName.isEmpty ? "上证指数" : indexName
        let big = String(format: "%.2f", price)
        let pctText = pct.map { ($0 > 0 ? "+" : "") + String(format: "%.2f%%", $0) } ?? "—"
        let clock = clockText(Date())
        let state = DndActivityAttributes.ContentState(
            endAt: nil,
            big: big,
            small: "\(pctText) · \(clock)",
            tone: (pct ?? 0) > 0 ? 1 : ((pct ?? 0) < 0 ? -1 : 0),
            progress: -1,
            badge: name,
            // 锁屏卡当前不渲染 small，副行实际走 line2，两处写同一份
            line1: "A股行情",
            line2: "\(pctText) · \(clock)"
        )
        let content = ActivityContent(state: state,
                                      staleDate: Date().addingTimeInterval(30 * 60))

        if let current = running.first {
            // 万一历史遗留了多条 market，只留第一条，其余收掉
            if running.count > 1 { end(Array(running.dropFirst())) }
            let key = "\(name)|\(big)|\(pctText)"
            let fresh = lastSentAt.map { Date().timeIntervalSince($0) < 10 * 60 } ?? false
            if key == lastSentKey && fresh { return }
            lastSentKey = key
            lastSentAt = Date()
            Task { await current.update(content) }
        } else {
            let attrs = DndActivityAttributes(title: "A股行情",
                                              subtitle: "\(pctText) · \(clock)",
                                              kind: "market")
            do {
                _ = try Activity.request(attributes: attrs, content: content, pushType: nil)
                lastSentKey = "\(name)|\(big)|\(pctText)"
                lastSentAt = Date()
            } catch {
                // 用户关了实时活动 / 超过上限等：静默，下一次 load 再试
                lastSentKey = nil
                lastSentAt = nil
            }
        }
    }

    /// 立即结束全部 market activity（退出登录清数据时用）。
    static func end() {
        let running = Activity<DndActivityAttributes>.activities
            .filter { $0.attributes.kind == "market" }
        if !running.isEmpty { end(running) }
    }

    private static func end(_ activities: [Activity<DndActivityAttributes>]) {
        lastSentKey = nil
        lastSentAt = nil
        Task {
            for activity in activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    // MARK: - 交易时段（简单版：不查节假日日历）

    /// 工作日 9:30–11:30 / 13:00–15:00（Asia/Shanghai，含端点）。
    /// 节假日会误判为交易时段，靠 staleDate 30 分钟变灰兜底；
    /// 要精确需接服务端交易日历，暂不做。
    static func isTradingTime(_ date: Date = Date()) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Shanghai") ?? .current
        let weekday = calendar.component(.weekday, from: date)
        guard (2...6).contains(weekday) else { return false }  // 周一…周五
        let minutes = calendar.component(.hour, from: date) * 60
            + calendar.component(.minute, from: date)
        return (570...690).contains(minutes) || (780...900).contains(minutes)
    }

    private static func clockText(_ date: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai")
        f.dateFormat = "HH:mm"
        return f.string(from: date)
    }
}
