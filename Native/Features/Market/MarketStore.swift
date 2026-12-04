import Foundation
import Combine

@MainActor
final class MarketStore: ObservableObject {
    @Published private(set) var rows: [Quote] = []
    @Published private(set) var serverTime: String?
    @Published private(set) var error: String?
    @Published private(set) var loading = false

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        if rows.isEmpty { loading = true }
        defer { loading = false }
        do {
            let snap: QuoteSnapshot = try await APIClient(token: token)
                .get("api/v1/quotes", as: QuoteSnapshot.self)
            // 服务端给的是字典，端上按代码升序稳定排列；有持仓时顺序另由后续接口覆盖。
            rows = snap.quotes.values.sorted { $0.code < $1.code }
            serverTime = snap.serverTime
            error = nil
        } catch {
            if rows.isEmpty {
                self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }

    func clear() { rows = []; serverTime = nil; error = nil }
}
