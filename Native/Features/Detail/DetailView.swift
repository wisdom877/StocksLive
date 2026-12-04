import SwiftUI

struct DetailView: View {
    let code: String
    let fallbackName: String
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store: DetailStore

    init(code: String, name: String) {
        self.code = code
        self.fallbackName = name
        _store = StateObject(wrappedValue: DetailStore(code: code))
    }

    private var quote: Quote? { store.quote }

    private var color: Color {
        guard let c = quote?.change else { return Tokens.flat }
        return c > 0 ? Tokens.up : (c < 0 ? Tokens.down : Tokens.flat)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                chartCard
                statsCard
            }
            .padding(16)
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(quote?.name.isEmpty == false ? (quote?.name ?? fallbackName) : fallbackName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                NavigationLink { CompanyIntelView(code: code).environmentObject(auth) } label: { Image(systemName: "building.2.crop.circle") }
                    .accessibilityLabel("公司资料、资金流与筹码")
            }
        }
        .task {
            await store.load(token: auth.token)
            // 分时只留 3 秒一刷；K 线不轮询，换周期时才重取。
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                if store.period == .min { await store.load(token: auth.token) }
            }
        }
        .onChange(of: store.period) { _, _ in
            Task { await store.loadChart(token: auth.token) }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(quote?.price.map { String(format: "%.2f", $0) } ?? "—")
                    .font(.system(size: 34, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(color)
                if let p = quote?.changePct {
                    Text(String(format: "%@%.2f%%", p > 0 ? "+" : "", p))
                        .font(.system(size: 16, weight: .medium, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(color)
                }
            }
            Text("\(code) · \(quote?.time ?? "")")
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(.secondary)
        }
    }

    private var chartCard: some View {
        VStack(spacing: 12) {
            Picker("周期", selection: $store.period) {
                ForEach(DetailStore.Period.allCases) { p in
                    Text(p.label).tag(p)
                }
            }
            .pickerStyle(.segmented)

            PriceChart(items: store.kline?.items ?? [],
                       prevClose: store.prevClose,
                       mode: store.period.chartMode)
                .frame(height: 240)
                .overlay {
                    if let e = store.error, store.kline == nil {
                        Text(e).font(.footnote).foregroundStyle(.secondary)
                    }
                }
        }
        .padding(14)
        .glassCard(.standard)
    }

    private var statsCard: some View {
        VStack(spacing: 0) {
            statRow("今开", quote?.open)
            divider
            statRow("最高", quote?.high)
            divider
            statRow("最低", quote?.low)
            divider
            statRow("昨收", quote?.prevClose)
            divider
            statRow("成交量", quote?.volume, unit: "手")
            divider
            statRow("成交额", quote?.amount, unit: "元")
        }
        .padding(.horizontal, 14)
        .glassCard(.standard)
    }

    private var divider: some View { Divider().opacity(0.4) }

    private func statRow(_ k: String, _ v: Double?, unit: String = "") -> some View {
        HStack {
            Text(k).font(.system(size: 14)).foregroundStyle(.secondary)
            Spacer()
            Text(v.map { String(format: "%.2f%@", $0, unit) } ?? "—")
                .font(.system(size: 14, weight: .medium, design: .rounded))
                .monospacedDigit()
        }
        .frame(height: 44)
    }
}
