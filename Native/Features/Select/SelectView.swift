import SwiftUI

struct RankRow: Decodable, Identifiable {
    let code: String
    let name: String
    let price: Double?
    let pct: Double?
    let amount: Double?
    let turnover: Double?

    var id: String { code }

    enum CodingKeys: String, CodingKey { case code, name, price, pct, amount, turnover }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        code = (try? c.decode(String.self, forKey: .code)) ?? ""
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        price = try? c.decode(Double.self, forKey: .price)
        pct = try? c.decode(Double.self, forKey: .pct)
        amount = try? c.decode(Double.self, forKey: .amount)
        turnover = try? c.decode(Double.self, forKey: .turnover)
    }
}

struct RankResp: Decodable {
    let date: String?
    let items: [RankRow]
    let total: Int?
}

@MainActor
final class SelectStore: ObservableObject {
    enum Sort: String, CaseIterable, Identifiable {
        case pct, amount, turnover
        var id: String { rawValue }
        var title: String {
            switch self {
            case .pct: return "涨幅"
            case .amount: return "成交额"
            case .turnover: return "换手"
            }
        }
    }

    @Published var sort: Sort = .pct
    @Published private(set) var rows: [RankRow] = []
    @Published private(set) var date: String?
    @Published private(set) var error: String?
    @Published private(set) var loading = false

    func reset() { rows = []; date = nil; error = nil }

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        if rows.isEmpty { loading = true }
        defer { loading = false }
        do {
            let d: RankResp = try await APIClient(token: token)
                .get("api/v1/rank?market=a&by=\(sort.rawValue)&limit=60", as: RankResp.self)
            rows = d.items
            date = d.date
            error = nil
        } catch {
            if rows.isEmpty {
                self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }
}

struct SelectView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = SelectStore()

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("排序", selection: $store.sort) {
                    ForEach(SelectStore.Sort.allCases) { s in
                        Text(s.title).tag(s)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.bottom, 10)

                List {
                    ForEach(store.rows) { r in
                        NavigationLink {
                            DetailView(code: r.code, name: r.name)
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(r.name).font(.system(size: 15, weight: .medium)).lineLimit(1)
                                    Text(r.code)
                                        .font(.system(size: 11, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 6)
                                if store.sort != .pct {
                                    let v = (store.sort == .amount ? r.amount : r.turnover) ?? 0
                                    Text(SelectView.money(v))
                                        .font(.system(size: 12, design: .rounded))
                                        .monospacedDigit()
                                        .foregroundStyle(.secondary)
                                        .frame(width: 62, alignment: .trailing)
                                }
                                Text(r.price.map { String(format: "%.2f", $0) } ?? "—")
                                    .font(.system(size: 16, weight: .medium, design: .rounded))
                                    .monospacedDigit()
                                Text(r.pct.map { String(format: "%@%.2f%%", $0 > 0 ? "+" : "", $0) } ?? "—")
                                    .font(.system(size: 12, weight: .medium, design: .rounded))
                                    .monospacedDigit()
                                    .foregroundStyle((r.pct ?? 0) > 0 ? Tokens.up : ((r.pct ?? 0) < 0 ? Tokens.down : Tokens.flat))
                                    .frame(width: 70, alignment: .trailing)
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .refreshable { await store.load(token: auth.token) }
            }
            .navigationTitle("选股")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if let d = store.date {
                        Text(String(d.suffix(5)))
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .overlay {
                if store.loading {
                    ProgressView()
                } else if store.rows.isEmpty, let e = store.error {
                    Text(e).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 78) }
        .task { await store.load(token: auth.token) }
        .onChange(of: store.sort) { _, _ in
            store.reset()
            Task { await store.load(token: auth.token) }
        }
    }

    static func money(_ v: Double) -> String {
        if v >= 1_0000_0000 { return String(format: "%.1f亿", v / 1_0000_0000) }
        if v >= 1_0000 { return String(format: "%.0f万", v / 1_0000) }
        return String(format: "%.0f", v)
    }
}
