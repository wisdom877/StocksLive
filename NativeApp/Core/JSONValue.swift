import Foundation

/// 灵活 JSON：服务器字段演进时原生端不崩，页面按需取字段。
enum JSONValue: Codable, Sendable {
    case null, bool(Bool), number(Double), string(String)
    case array([JSONValue]), object([String: JSONValue])
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }
    subscript(_ key: String) -> JSONValue {
        if case .object(let o) = self { return o[key] ?? .null }; return .null
    }
    var str: String? { if case .string(let s) = self { return s }; if case .number(let n) = self { return "\(n)" }; return nil }
    var num: Double? { if case .number(let n) = self { return n }; if case .string(let s) = self { return Double(s) }; return nil }
    var arr: [JSONValue] { if case .array(let a) = self { return a }; return [] }
    var obj: [String: JSONValue] { if case .object(let o) = self { return o }; return [:] }
    var isNull: Bool { if case .null = self { return true }; return false }
    /// 递归找第一个非空数组字段（兼容 list/items/data/rows 等包装）
    func firstArray(_ keys: [String]) -> [JSONValue] {
        for k in keys where !self[k].arr.isEmpty { return self[k].arr }
        if !arr.isEmpty { return arr }
        for k in ["data", "result"] where !self[k].isNull { return self[k].firstArray(keys) }
        return []
    }
}
