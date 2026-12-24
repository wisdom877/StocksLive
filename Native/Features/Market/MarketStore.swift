import Foundation
import Combine
import WidgetKit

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
            syncWidgetAndActivity()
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
                syncWidgetAndActivity()
                loading = false
                return
            }
            if rows.isEmpty {
                self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }

    func clear() {
        rows = []; hold = []; watch = []; serverTime = nil; self.error = nil
        // 退出登录后小组件别再挂着持仓涨跌，灵动岛行情一并收掉
        let changed = WidgetSnapshot.write { s in
            s.holdPct = nil
            s.indexName = nil
            s.indexPrice = nil
            s.indexPct = nil
        }
        if changed { WidgetCenter.shared.reloadAllTimelines() }
        MarketActivity.end()
    }

    /// 加载成功后把行情一半写进小组件快照，并驱动灵动岛行情。
    /// 数值先按显示精度（2 位小数）取整再写：盘中 15 秒一刷，
    /// 显示没变就不 reload 时间线，省小组件刷新预算。
    private func syncWidgetAndActivity() {
        let pcts = hold.compactMap(\.changePct)
        let holdPct = pcts.isEmpty ? nil : pcts.reduce(0, +) / Double(pcts.count)
        // 先认名字含「上证」的指数行，再认 code 含 000001，最后退回第一行；
        // 只按 code 找会先撞上深市 000001（平安银行）
        let index = rows.first { $0.name.contains("上证") }
            ?? rows.first { $0.code.contains("000001") }
            ?? rows.first
        let changed = WidgetSnapshot.write { s in
            s.holdPct = holdPct.map(Self.rounded2)
            s.indexName = index.flatMap { $0.name.isEmpty ? nil : $0.name }
            s.indexPrice = index?.price.map(Self.rounded2)
            s.indexPct = index?.changePct.map(Self.rounded2)
        }
        if changed { WidgetCenter.shared.reloadAllTimelines() }
        MarketActivity.startOrUpdate(indexName: index?.name ?? "上证指数",
                                     price: index?.price,
                                     pct: index?.changePct)
    }

    private static func rounded2(_ v: Double) -> Double {
        (v * 100).rounded() / 100
    }
}
