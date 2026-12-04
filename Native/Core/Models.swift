import Foundation

/// 行情一行。上游字段可能给数字也可能给字符串，这里统一走宽容解析。
struct Quote: Decodable, Identifiable, Hashable {
    let code: String
    let name: String
    let price: Double?
    let prevClose: Double?
    let open: Double?
    let high: Double?
    let low: Double?
    let volume: Double?
    let amount: Double?
    let time: String?

    var id: String { code }

    var change: Double? {
        guard let p = price, let prev = prevClose, prev > 0 else { return nil }
        return p - prev
    }

    var changePct: Double? {
        guard let c = change, let prev = prevClose, prev > 0 else { return nil }
        return c / prev * 100
    }

    enum CodingKeys: String, CodingKey {
        case code, name, price, prev_close, open, high, low, volume, amount, time
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = (try? c.decode(String.self, forKey: .code)) ?? ""
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        price = Quote.number(c, .price)
        prevClose = Quote.number(c, .prev_close)
        open = Quote.number(c, .open)
        high = Quote.number(c, .high)
        low = Quote.number(c, .low)
        volume = Quote.number(c, .volume)
        amount = Quote.number(c, .amount)
        time = try? c.decode(String.self, forKey: .time)
    }

    /// 用构造器造一条最小行情（搜索结果只有价和涨幅时用）。
    init(code: String, name: String, price: Double?, prevClose: Double?) {
        self.code = code; self.name = name
        self.price = price; self.prevClose = prevClose
        self.open = nil; self.high = nil; self.low = nil
        self.volume = nil; self.amount = nil; self.time = nil
    }

    private static func number(_ c: KeyedDecodingContainer<CodingKeys>, _ key: CodingKeys) -> Double? {
        if let d = try? c.decode(Double.self, forKey: key) { return d }
        if let s = try? c.decode(String.self, forKey: key) { return Double(s) }
        return nil
    }
}

/// /api/v1/quotes 的骨架。market 段结构随服务端演进，端上只取 quotes。
struct QuoteSnapshot: Decodable {
    let serverTime: String?
    let quotes: [String: Quote]

    enum CodingKeys: String, CodingKey { case server_time, quotes }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        serverTime = try? c.decode(String.self, forKey: .server_time)
        quotes = (try? c.decode([String: Quote].self, forKey: .quotes)) ?? [:]
    }
}

struct TokenResponse: Decodable {
    let token: String
    let uid: String?
}

// MARK: - K 线

struct KItem: Decodable, Hashable {
    let t: String
    let o: Double?
    let c: Double?
    let h: Double?
    let l: Double?
    let v: Double?

    enum CodingKeys: String, CodingKey { case t, o, c, h, l, v }

    init(from decoder: Decoder) throws {
        let k = try decoder.container(keyedBy: CodingKeys.self)
        t = (try? k.decode(String.self, forKey: .t)) ?? ""
        o = Self.num(k, .o); c = Self.num(k, .c)
        h = Self.num(k, .h); l = Self.num(k, .l)
        v = Self.num(k, .v)
    }

    private static func num(_ k: KeyedDecodingContainer<CodingKeys>, _ key: CodingKeys) -> Double? {
        if let d = try? k.decode(Double.self, forKey: key) { return d }
        if let s = try? k.decode(String.self, forKey: key) { return Double(s) }
        return nil
    }
}

struct KLine: Decodable {
    let code: String?
    let period: String?
    let items: [KItem]
    let prevClose: Double?

    enum CodingKeys: String, CodingKey { case code, period, items, prev_close }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = try? c.decode(String.self, forKey: .code)
        period = try? c.decode(String.self, forKey: .period)
        items = (try? c.decode([KItem].self, forKey: .items)) ?? []
        prevClose = try? c.decode(Double.self, forKey: .prev_close)
    }
}

// MARK: - 搜索

struct SearchItem: Decodable, Identifiable {
    let code: String
    let name: String
    let price: Double?
    let pct: Double?

    var id: String { code }

    enum CodingKeys: String, CodingKey { case code, name, price, pct }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = (try? c.decode(String.self, forKey: .code)) ?? ""
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        price = try? c.decode(Double.self, forKey: .price)
        pct = try? c.decode(Double.self, forKey: .pct)
    }
}

struct SearchResp: Decodable {
    let items: [SearchItem]
}

// MARK: - 工作台

struct WorkType: Decodable, Identifiable {
    let id: Int
    let name: String
    let count: Int?
}

struct WorkTask: Decodable, Identifiable {
    let id: Int
    let typeId: Int?
    let title: String
    let note: String?
    let dueAt: String
    let done: Int?
    let head: String?

    var isDone: Bool { (done ?? 0) != 0 }

    enum CodingKeys: String, CodingKey {
        case id, title, note, done, head
        case typeId = "type_id"
        case dueAt = "due_at"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decode(Int.self, forKey: .id)) ?? 0
        typeId = try? c.decode(Int.self, forKey: .typeId)
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        note = try? c.decode(String.self, forKey: .note)
        dueAt = (try? c.decode(String.self, forKey: .dueAt)) ?? ""
        done = try? c.decode(Int.self, forKey: .done)
        head = try? c.decode(String.self, forKey: .head)
    }
}

struct DailyReminder: Decodable, Identifiable {
    let time: String
    let text: String
    let on: Bool?

    var id: String { time + text }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        time = (try? c.decode(String.self, forKey: .time)) ?? ""
        text = (try? c.decode(String.self, forKey: .text)) ?? ""
        on = try? c.decode(Bool.self, forKey: .on)
    }

    enum CodingKeys: String, CodingKey { case time, text, on }
}

struct WorkResp: Decodable {
    let types: [WorkType]
    let tasks: [WorkTask]
    let daily: [DailyReminder]
    let today: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        types = (try? c.decode([WorkType].self, forKey: .types)) ?? []
        tasks = (try? c.decode([WorkTask].self, forKey: .tasks)) ?? []
        daily = (try? c.decode([DailyReminder].self, forKey: .daily)) ?? []
        today = try? c.decode(String.self, forKey: .today)
    }

    enum CodingKeys: String, CodingKey { case types, tasks, daily, today }
}

// MARK: - 持仓 / 关注 榜

struct BoardItem: Decodable, Identifiable {
    let code: String
    let name: String
    let bucket: String
    let price: Double?
    let pct: Double?
    let prevClose: Double?

    var id: String { code }

    enum CodingKeys: String, CodingKey {
        case code, name, bucket, price, pct, prev_close
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = (try? c.decode(String.self, forKey: .code)) ?? ""
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        bucket = (try? c.decode(String.self, forKey: .bucket)) ?? "watch"
        price = try? c.decode(Double.self, forKey: .price)
        pct = try? c.decode(Double.self, forKey: .pct)
        prevClose = try? c.decode(Double.self, forKey: .prev_close)
    }
}

struct BoardResp: Decodable {
    let serverTime: String?
    let items: [BoardItem]

    enum CodingKeys: String, CodingKey { case server_time, stocks }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        serverTime = try? c.decode(String.self, forKey: .server_time)
        items = (try? c.decode([BoardItem].self, forKey: .stocks)) ?? []
    }
}
