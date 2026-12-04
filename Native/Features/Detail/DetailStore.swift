import Foundation
import Combine

@MainActor
final class DetailStore: ObservableObject {
    enum Period: String, CaseIterable, Identifiable {
        case min, day, week, month
        var id: String { rawValue }
        var label: String {
            switch self {
            case .min: return "分时"
            case .day: return "日K"
            case .week: return "周K"
            case .month: return "月K"
            }
        }
        var chartMode: PriceChart.Mode { self == .min ? .line : .candle }
    }

    let code: String
    @Published private(set) var quote: Quote?
    @Published private(set) var kline: KLine?
    @Published var period: Period = .min
    @Published private(set) var error: String?
    @Published private(set) var loadingChart = false

    init(code: String) { self.code = code }

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        let client = APIClient(token: token)
        async let q: Quote? = try? client.get("api/v1/quote/\(code)", as: Quote.self)
        async let k: KLine? = try? client.get("api/v1/kline/\(code)?period=\(period.rawValue)&limit=160", as: KLine.self)
        let (qq, kk) = await (q, k)
        if let qq { quote = qq }
        if let kk, !kk.items.isEmpty { kline = kk }
        if kline == nil { error = "暂无 K 线数据" } else { error = nil }
    }

    func loadChart(token: String?) async {
        guard let token, !token.isEmpty else { return }
        loadingChart = true
        defer { loadingChart = false }
        if let k: KLine = try? await APIClient(token: token)
            .get("api/v1/kline/\(code)?period=\(period.rawValue)&limit=160", as: KLine.self),
           !k.items.isEmpty {
            kline = k
            error = nil
        } else if kline == nil {
            error = "暂无 K 线数据"
        }
    }

    var prevClose: Double? {
        if let p = quote?.prevClose, p > 0 { return p }
        if let p = kline?.prevClose, p > 0 { return p }
        return nil
    }
}
