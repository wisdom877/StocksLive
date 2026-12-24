import AppIntents
import Foundation

/// F3 快捷指令 / Siri 入口。
///
/// 双通道通知 UI（与集成方约定，NativeRoot 已消费）：
/// - 热启动：发 Notification.Name("intent.startFocus" / "intent.standby")；
/// - 冷启动：写 UserDefaults flag "intent.pendingFocus" / "intent.pendingStandby"（Bool），
///   NativeRoot 出现时消费并清除。openAppWhenRun=true 时 App 会被拉起，
///   perform 可能跑在 UI 就绪之前，所以 flag 是冷启动的兜底，通知是热启动的即时通道。

enum IntentBridge {
    static let startFocusNote = Notification.Name("intent.startFocus")
    static let standbyNote = Notification.Name("intent.standby")
    static let pendingFocusKey = "intent.pendingFocus"
    static let pendingStandbyKey = "intent.pendingStandby"

    static func requestFocus() {
        UserDefaults.standard.set(true, forKey: pendingFocusKey)
        NotificationCenter.default.post(name: startFocusNote, object: nil)
    }

    static func requestStandby() {
        UserDefaults.standard.set(true, forKey: pendingStandbyKey)
        NotificationCenter.default.post(name: standbyNote, object: nil)
    }
}

// MARK: - 开始专注

struct StartFocusIntent: AppIntent {
    static var title: LocalizedStringResource = "开始专注"
    static var description = IntentDescription("打开 App 并进入专注页。")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult & ProvidesDialog {
        IntentBridge.requestFocus()
        return .result(dialog: "好，打开专注页。")
    }
}

// MARK: - 进入待机

struct EnterStandbyIntent: AppIntent {
    static var title: LocalizedStringResource = "进入待机"
    static var description = IntentDescription("打开 App 并进入待机轮播页。")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult & ProvidesDialog {
        IntentBridge.requestStandby()
        return .result(dialog: "好，进入待机。")
    }
}

// MARK: - 查持仓（读 App Group 快照，不拉起 App）

/// 快照约定（与小组件/另一路并行开发共享）：
/// App Group suite "group.com.example.stocks"，key "widget.snapshot"，
/// 值为 JSON（Data 或 String 均可），字段：
/// holdPct（持仓盈亏 %）、indexName、indexPrice、indexPct、nextTitle（下一条提醒标题）。
/// 数字字段可能是 Double 也可能是 String，这里全部容错解析，缺哪个就不报哪个。
struct CheckHoldingsIntent: AppIntent {
    static var title: LocalizedStringResource = "查持仓"
    static var description = IntentDescription("读最近一次持仓快照，报盈亏、指数和下一条提醒。")
    static var openAppWhenRun: Bool = false

    func perform() async throws -> some IntentResult & ProvidesDialog {
        return .result(dialog: IntentDialog(stringLiteral: Self.summary()))
    }

    private static func summary() -> String {
        guard let snap = loadSnapshot(), !snap.isEmpty else {
            return "暂时没有持仓快照，打开 App 刷新一次后再问我。"
        }
        var parts: [String] = []
        if let hold = number(snap["holdPct"]) {
            parts.append("持仓\(hold >= 0 ? "盈利" : "亏损") \(String(format: "%.2f", abs(hold)))%")
        }
        let indexName = text(snap["indexName"])
        let indexPrice = number(snap["indexPrice"])
        let indexPct = number(snap["indexPct"])
        if let indexName, indexPrice != nil || indexPct != nil {
            var s = indexName
            if let indexPrice { s += " \(String(format: "%.2f", indexPrice))" }
            if let indexPct { s += "，\(indexPct >= 0 ? "涨" : "跌") \(String(format: "%.2f", abs(indexPct)))%" }
            parts.append(s)
        }
        if let next = text(snap["nextTitle"]), !next.isEmpty {
            parts.append("下一条提醒：\(next)")
        }
        if parts.isEmpty {
            return "快照里还没有可报的数据，打开 App 刷新一次后再问我。"
        }
        return parts.joined(separator: "；") + "。"
    }

    private static func loadSnapshot() -> [String: Any]? {
        guard let defaults = UserDefaults(suiteName: "group.com.example.stocks") else { return nil }
        let raw = defaults.object(forKey: "widget.snapshot")
        let data: Data?
        switch raw {
        case let d as Data: data = d
        case let s as String: data = Data(s.utf8)
        case let dict as [String: Any]: return dict
        default: data = nil
        }
        guard let data,
              let obj = try? JSONSerialization.jsonObject(with: data),
              let dict = obj as? [String: Any] else { return nil }
        return dict
    }

    private static func number(_ v: Any?) -> Double? {
        switch v {
        case let n as NSNumber: return n.doubleValue
        case let s as String:
            return Double(s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "%", with: ""))
        default: return nil
        }
    }

    private static func text(_ v: Any?) -> String? {
        switch v {
        case let s as String: return s
        case let n as NSNumber: return n.stringValue
        default: return nil
        }
    }
}

// MARK: - 快捷指令短语（Siri / 快捷指令 App 里直接出现）

struct StocksLiveShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: StartFocusIntent(),
            phrases: [
                "在 \(.applicationName) 开始专注",
                "用 \(.applicationName) 开始专注",
                "\(.applicationName) 开始专注",
            ],
            shortTitle: "开始专注",
            systemImageName: "timer"
        )
        AppShortcut(
            intent: EnterStandbyIntent(),
            phrases: [
                "在 \(.applicationName) 进入待机",
                "用 \(.applicationName) 进入待机",
                "\(.applicationName) 待机",
            ],
            shortTitle: "进入待机",
            systemImageName: "moon.zzz.fill"
        )
        AppShortcut(
            intent: CheckHoldingsIntent(),
            phrases: [
                "在 \(.applicationName) 查持仓",
                "用 \(.applicationName) 查持仓",
                "\(.applicationName) 持仓怎么样",
            ],
            shortTitle: "查持仓",
            systemImageName: "chart.line.uptrend.xyaxis"
        )
    }
}
