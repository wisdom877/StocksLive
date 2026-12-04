import Foundation

/// 行情一行。上游字段可能给数字也可能给字符串，这里统一走宽容解析。
struct Quote: Decodable, Identifiable, Hashable {
    let code: String
    let name: String
    let price: Double?
    let prevClose: Double?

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
        case code, name, price, prev_close
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = (try? c.decode(String.self, forKey: .code)) ?? ""
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        price = Quote.number(c, .price)
        prevClose = Quote.number(c, .prev_close)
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
