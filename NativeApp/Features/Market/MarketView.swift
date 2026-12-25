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

    @State private var seg = 0
    var body: some View {
            ScrollView {
                VStack(spacing: 10) {
                    WebSeg(items:["我的持仓","自选","市场"], sel:$seg)
                    if let state = store.payload?.market_state {
                        Text(state).font(.caption).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if let indices = store.payload?.indices, !indices.isEmpty {
                        GlassCard {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("指数").font(.system(size:13,weight:.semibold)).foregroundStyle(DS.muted(scheme))
                                ForEach(indices) { row($0) }
                            }
                        }
                    }
                    if let rows = store.payload?.rows, !rows.isEmpty {
                        GlassCard {
                            VStack(alignment: .leading, spacing: 10) {
                                Text(seg==2 ? "市场" : seg==1 ? "自选" : "我的持仓").font(.system(size:13,weight:.semibold)).foregroundStyle(DS.muted(scheme))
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
                .padding(.horizontal,16).padding(.top,4)
            }
            .refreshable { await store.load() }
            .task { await store.load() }
    }

    private func row(_ r: MarketPayloadNative.Row) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(r.name ?? "—").font(.system(size:15,weight:.medium)).lineLimit(1)
                if let code = r.code {
                    Text(code).font(.system(size:12)).foregroundStyle(DS.muted(scheme))
                }
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text(r.price.map { String(format: "%.2f", $0) } ?? "—")
                    .font(.system(size:15).monospacedDigit())
                Text(pctText(r.pct)).font(.system(size:13).monospacedDigit())
                    .foregroundStyle(pctColor(r.pct))
            }
        }
        .padding(.vertical,6)
    }
}
