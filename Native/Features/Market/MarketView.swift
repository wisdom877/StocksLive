import SwiftUI

struct QuoteRow: View {
    let quote: Quote

    private var color: Color {
        guard let c = quote.change else { return Tokens.flat }
        if c > 0 { return Tokens.up }
        if c < 0 { return Tokens.down }
        return Tokens.flat
    }

    private var priceText: String {
        guard let p = quote.price else { return "—" }
        return String(format: "%.2f", p)
    }

    private var pctText: String {
        guard let p = quote.changePct else { return "—" }
        return String(format: "%@%.2f%%", p > 0 ? "+" : "", p)
    }

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(quote.name.isEmpty ? quote.code : quote.name)
                    .font(.system(size: 16, weight: .medium))
                    .lineLimit(1)
                Text(quote.code)
                    .font(.system(size: 12, weight: .regular, design: .monospaced))
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Text(priceText)
                .font(.system(size: 17, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(color)
            Text(pctText)
                .font(.system(size: 13, weight: .medium, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(color)
                .frame(width: 74, alignment: .trailing)
        }
        .padding(.vertical, 8)
        .contentShape(Rectangle())
    }
}

struct MarketView: View {
    @EnvironmentObject private var auth: AuthStore
    @EnvironmentObject private var app: AppState
    @StateObject private var store = MarketStore()
    @StateObject private var clock = MarketClock()
    @State private var showSearch = false
    @State private var sub: SubPage?

    private enum SubPage: String, Identifiable {
        case select, notes, tags, me
        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack {
            Group {
                if store.rows.isEmpty {
                    emptyState
                } else {
                    List {
                        if !store.hold.isEmpty {
                            Section("持仓") {
                                ForEach(store.hold) { q in row(q) }
                            }
                        }
                        if !store.watch.isEmpty {
                            Section("关注") {
                                ForEach(store.watch) { q in row(q) }
                            }
                        }
                    }
                    .listStyle(.plain)
                    .scrollContentBackground(.hidden)
                    .refreshable { await store.load(token: auth.token) }
                }
            }
            .navigationTitle("行情")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    HStack(spacing: 14) {
                        Button {
                            Haptic.rigid()
                            app.standby = true
                        } label: {
                            Image(systemName: "moon.stars")
                        }
                        Button {
                            showSearch = true
                        } label: {
                            Image(systemName: "magnifyingglass")
                        }
                        Button {
                            Task { await store.load(token: auth.token) }
                        } label: {
                            Image(systemName: "arrow.clockwise")
                        }
                        Menu {
                            Button("选股") { sub = .select }
                            Button("标签与板块") { sub = .tags }
                            Button("笔记") { sub = .notes }
                            Button("我的") { sub = .me }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                    }
                }
                ToolbarItem(placement: .topBarLeading) {
                    if let t = store.serverTime {
                        Text(t.suffix(8))
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
        .sheet(item: $sub) { page in
            Group {
                switch page {
                case .select: SelectView()
                case .notes: NotesView()
                case .tags: TagsView()
                case .me: SettingsView()
                }
            }
            .environmentObject(auth)
            .environmentObject(app)
        }
        .sheet(isPresented: $showSearch) {
            GlobalSearchView().environmentObject(auth)
        }
        .task {
            await store.load(token: auth.token)
            clock.start()
        }
        .onChange(of: clock.tick) { _, _ in
            Task { await store.load(token: auth.token) }
        }
        .onDisappear { clock.stop() }
    }

    private func row(_ q: Quote) -> some View {
        NavigationLink {
            DetailView(code: q.code, name: q.name)
        } label: {
            QuoteRow(quote: q)
        }
    }

    private var emptyState: some View {
        VStack(spacing: 12) {
            if store.loading {
                ProgressView()
            } else if let e = store.error {
                Image(systemName: "wifi.exclamationmark")
                    .font(.system(size: 28, weight: .light))
                    .foregroundStyle(.secondary)
                Text(e).font(.footnote).foregroundStyle(.secondary)
                Button("重试") { Task { await store.load(token: auth.token) } }
                    .buttonStyle(.bordered)
            } else {
                Image(systemName: "tray")
                    .font(.system(size: 28, weight: .light))
                    .foregroundStyle(.secondary)
                Text("自选与持仓为空").font(.footnote).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
