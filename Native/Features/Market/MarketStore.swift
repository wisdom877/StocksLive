import Foundation
import Combine

@MainActor
final class MarketStore: ObservableObject {
    @Published private(set) var hold: [Quote] = []
    @Published private(set) var watch: [Quote] = []
    @Published private(set) var rows: [Quote] = []
    @Published private(set) var serverTime: String?
    @Published private(set) var error: String?
    @Published private(set) var loading = false

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        if rows.isEmpty { loading = true }
        defer { loading = false }
        do {
            let board: BoardResp = try await APIClient(token: token)
                .get("api/v1/board", as: BoardResp.self)
            var h: [Quote] = [], w: [Quote] = []
            for it in board.items {
                // board 只给价和涨幅，昨收按涨幅反推，保证涨跌幅列不空
                let prev = it.prevClose ?? {
                    guard let p = it.price, let pct = it.pct, pct > -100, pct != 0 else { return nil }
                    return p / (1 + pct / 100)
                }()
                let q = Quote(code: it.code, name: it.name, price: it.price, prevClose: prev)
                if it.bucket == "hold" { h.append(q) } else { w.append(q) }
            }
            hold = h.sorted { $0.code < $1.code }
            watch = w.sorted { $0.code < $1.code }
            rows = hold + watch
            serverTime = board.serverTime ?? serverTime
            self.error = nil
            loading = false
            return
        } catch {
            // 榜单不可用时退回纯行情快照，至少还能看到价
            if let snap: QuoteSnapshot = try? await APIClient(token: token)
                .get("api/v1/quotes", as: QuoteSnapshot.self) {
                hold = []
                watch = snap.quotes.values.sorted { $0.code < $1.code }
                rows = watch
                serverTime = snap.serverTime
                self.error = nil
                loading = false
                return
            }
            if rows.isEmpty {
                self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }

    func clear() { rows = []; hold = []; watch = []; serverTime = nil; self.error = nil }
}
