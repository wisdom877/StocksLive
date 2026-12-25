import Foundation

/// 桌面 / 锁屏小组件与快捷指令共读的快照。
///
/// App 侧（MarketStore / WorkStore）在数据加载成功后各写自己那一半字段，
/// Widget 扩展只读。两边靠 App Group 的 UserDefaults 共享：
/// suite `group.top.wisdomhqq.stocks`，key `widget.snapshot`，值是 JSON Data。
/// 日期统一 ISO8601 字符串，字段名即 JSON key，外部（快捷指令）按此容错解析，
/// 改字段名等于改协议，不要随意动。
///
/// 只依赖 Foundation：Shared 同时编进 app / widget / HD 三个 target。
struct WidgetSnapshot: Codable, Equatable {
    /// 下一条未完成提醒的标题；没有则为 nil
    var nextTitle: String?
    /// 下一条未完成提醒的时刻
    var nextAt: Date?
    /// 今日待办数（未完成且到期日在今天）
    var todayPending: Int
    /// 持仓平均涨跌幅（%），无持仓或无行情为 nil
    var holdPct: Double?
    /// 指数名（上证指数等，找不到指数时是榜单第一行）
    var indexName: String?
    /// 指数点位
    var indexPrice: Double?
    /// 指数涨跌幅（%）
    var indexPct: Double?
    /// 最近一次写入时刻（任一半字段更新都会刷新）
    var updatedAt: Date

    init(nextTitle: String? = nil, nextAt: Date? = nil, todayPending: Int = 0,
         holdPct: Double? = nil, indexName: String? = nil,
         indexPrice: Double? = nil, indexPct: Double? = nil,
         updatedAt: Date = Date(timeIntervalSince1970: 0)) {
        self.nextTitle = nextTitle
        self.nextAt = nextAt
        self.todayPending = todayPending
        self.holdPct = holdPct
        self.indexName = indexName
        self.indexPrice = indexPrice
        self.indexPct = indexPct
        self.updatedAt = updatedAt
    }

    enum CodingKeys: String, CodingKey {
        case nextTitle, nextAt, todayPending, holdPct
        case indexName, indexPrice, indexPct, updatedAt
    }

    /// nil 字段也写成 JSON null（而不是缺 key），外部解析不用猜字段在不在。
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(nextTitle, forKey: .nextTitle)
        try c.encode(nextAt, forKey: .nextAt)
        try c.encode(todayPending, forKey: .todayPending)
        try c.encode(holdPct, forKey: .holdPct)
        try c.encode(indexName, forKey: .indexName)
        try c.encode(indexPrice, forKey: .indexPrice)
        try c.encode(indexPct, forKey: .indexPct)
        try c.encode(updatedAt, forKey: .updatedAt)
    }

    /// 容错解码：缺字段 / null 都给默认值，旧版本写下的快照也能读。
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        nextTitle = try c.decodeIfPresent(String.self, forKey: .nextTitle)
        nextAt = try c.decodeIfPresent(Date.self, forKey: .nextAt)
        todayPending = try c.decodeIfPresent(Int.self, forKey: .todayPending) ?? 0
        holdPct = try c.decodeIfPresent(Double.self, forKey: .holdPct)
        indexName = try c.decodeIfPresent(String.self, forKey: .indexName)
        indexPrice = try c.decodeIfPresent(Double.self, forKey: .indexPrice)
        indexPct = try c.decodeIfPresent(Double.self, forKey: .indexPct)
        updatedAt = try c.decodeIfPresent(Date.self, forKey: .updatedAt)
            ?? Date(timeIntervalSince1970: 0)
    }

    // MARK: - App Group 存取

    static var suiteName: String { WidgetWorkAPI.suiteName }
    static let storageKey = "widget.snapshot"

    /// App Group 没配好时 suite 可能为 nil；退回 standard 至少 App 内自洽，
    /// Widget 读不到就显示「打开日刊同步」，不会崩。
    private static var defaults: UserDefaults {
        UserDefaults(suiteName: suiteName) ?? .standard
    }

    private static var encoder: JSONEncoder {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        e.outputFormatting = [.sortedKeys]
        return e
    }

    private static var decoder: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }

    /// 读当前快照；从没写过（或数据坏了）返回 nil。
    static func read() -> WidgetSnapshot? {
        guard let data = defaults.data(forKey: storageKey) else { return nil }
        return try? decoder.decode(WidgetSnapshot.self, from: data)
    }

    /// 读-改-写：闭包只改自己负责的那一半字段，另一半原样保留。
    /// 返回除 updatedAt 外是否有字段真的变了，调用方据此决定要不要
    /// reload 小组件时间线（行情 15 秒一刷，无变化就别烧刷新预算）。
    /// 调用方都在 MainActor 上（两个 Store），读-改-写不会互相踩。
    @discardableResult
    static func write(_ merge: (inout WidgetSnapshot) -> Void) -> Bool {
        let old = read()
        var next = old ?? WidgetSnapshot()
        merge(&next)
        next.updatedAt = Date()
        guard let data = try? encoder.encode(next) else { return false }
        defaults.set(data, forKey: storageKey)
        guard var before = old else { return true }
        before.updatedAt = next.updatedAt
        return before != next
    }
}
