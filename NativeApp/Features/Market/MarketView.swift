import SwiftUI

struct MarketPayloadNative: Codable {
    var ok: Bool?
    var market_state: String?
    var indices: [Row]?
    var rows: [Row]?
    struct Row: Codable, Identifiable {
        var code: String?
        var name: String?
        var price: Double?
        var pct: Double?
        var bucket: String?
        var id: String { code ?? name ?? UUID().uuidString }
    }
}

@MainActor @Observable
final class MarketStore {
    var payload: MarketPayloadNative?
    var errorText: String?
    var isLoading = false

    func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            payload = try await APIClient.shared.get("widget/market", as: MarketPayloadNative.self)
            errorText = nil
        } catch APIClient.APIError.noToken {
            errorText = "打开一次 Web 版登录后自动配对，原生版即可同步"
        } catch {
            errorText = "行情加载失败，下拉重试"
        }
    }
}

/// 行情页一期：指数 + 自选/持仓（与现版行情速览同口径），详情二期补 K线。
struct MarketView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var store = MarketStore()

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    if let state = store.payload?.market_state {
                        Text(state).font(.caption).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if let indices = store.payload?.indices, !indices.isEmpty {
                        GlassCard {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("指数").font(.headline)
                                ForEach(indices) { row($0) }
                            }
                        }
                    }
                    if let rows = store.payload?.rows, !rows.isEmpty {
                        GlassCard {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("自选 / 持仓").font(.headline)
                                ForEach(rows) { row($0) }
                            }
                        }
                    }
                    if store.payload == nil, !store.isLoading {
                        ContentUnavailableView("暂无行情",
                            systemImage: "chart.line.uptrend.xyaxis",
                            description: Text(store.errorText ?? "下拉刷新"))
                    }
                }
                .padding(16)
            }
            .background(DS.background(scheme))
            .navigationTitle("行情")
            .toolbar { ToolbarItem(placement: .topBarTrailing) { NavigationLink { SettingsView() } label: { Image(systemName: "gearshape") } } }
            .refreshable { await store.load() }
            .task { await store.load() }
        }
    }

    private func row(_ r: MarketPayloadNative.Row) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(r.name ?? "—").font(.body)
                if let code = r.code {
                    Text(code).font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(r.price.map { String(format: "%.2f", $0) } ?? "—")
                    .font(.body.monospacedDigit())
                Text(pctText(r.pct)).font(.caption.monospacedDigit())
                    .foregroundStyle(pctColor(r.pct))
            }
        }
        .frame(minHeight: 44)
    }
}
