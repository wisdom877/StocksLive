import SwiftUI

private struct GlobalStockHit: Decodable, Identifiable {
    let code: String; let name: String; let type: String?; let price: Double?; let pct: Double?; let tracked: String?
    var id: String { code }
}
private struct GlobalNewsHit: Decodable, Identifiable {
    let id: Int; let title: String; let source: String?; let url: String?; let publishedAt: String?; let summary: String?
    enum CodingKeys: String, CodingKey { case id, title, source, url, summary; case publishedAt = "published_at" }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decode(Int.self, forKey: .id)) ?? 0
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        source = try? c.decode(String.self, forKey: .source)
        url = try? c.decode(String.self, forKey: .url)
        publishedAt = try? c.decode(String.self, forKey: .publishedAt)
        summary = try? c.decode(String.self, forKey: .summary)
    }
}
private struct GlobalMarkHit: Decodable, Identifiable {
    let id: Int; let quote: String; let note: String?; let style: String?; let day: String?
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decode(Int.self, forKey: .id)) ?? 0
        quote = (try? c.decode(String.self, forKey: .quote)) ?? ""
        note = try? c.decode(String.self, forKey: .note)
        style = try? c.decode(String.self, forKey: .style)
        day = try? c.decode(String.self, forKey: .day)
    }
    enum CodingKeys: String, CodingKey { case id, quote, note, style, day }
}
private struct GlobalSearchResponse: Decodable {
    let stocks: [GlobalStockHit]; let news: [GlobalNewsHit]; let notes: [NoteItem]; let marks: [GlobalMarkHit]
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        stocks = (try? c.decode([GlobalStockHit].self, forKey: .stocks)) ?? []
        news = (try? c.decode([GlobalNewsHit].self, forKey: .news)) ?? []
        notes = (try? c.decode([NoteItem].self, forKey: .notes)) ?? []
        marks = (try? c.decode([GlobalMarkHit].self, forKey: .marks)) ?? []
    }
    enum CodingKeys: String, CodingKey { case stocks, news, notes, marks }
}

@MainActor
private final class GlobalSearchStore: ObservableObject {
    @Published private(set) var result = GlobalSearchResponse.empty
    @Published private(set) var loading = false
    @Published private(set) var error: String?

    func search(_ query: String, token: String?) async {
        guard let token else { return }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { result = .empty; error = nil; return }
        loading = true; defer { loading = false }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        let encoded = q.addingPercentEncoding(withAllowedCharacters: allowed) ?? q
        do { result = try await APIClient(token: token).get("api/v1/global-search?q=\(encoded)&limit=15", as: GlobalSearchResponse.self); error = nil }
        catch { self.error = error.localizedDescription }
    }
}

private extension GlobalSearchResponse {
    static var empty: GlobalSearchResponse { GlobalSearchResponse(stocks: [], news: [], notes: [], marks: []) }
    init(stocks: [GlobalStockHit], news: [GlobalNewsHit], notes: [NoteItem], marks: [GlobalMarkHit]) { self.stocks = stocks; self.news = news; self.notes = notes; self.marks = marks }
}

struct GlobalSearchView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = GlobalSearchStore()
    @State private var query = ""

    var body: some View {
        NavigationStack {
            resultsList
                .navigationTitle("全局搜索")
                .navigationBarTitleDisplayMode(.inline)
                .searchable(text: $query, prompt: "股票、新闻、笔记和批注")
                .task(id: query) {
                    try? await Task.sleep(nanoseconds: 250_000_000)
                    await store.search(query, token: auth.token)
                }
                .refreshable { await store.search(query, token: auth.token) }
        }
    }

    private var resultsList: some View {
        List {
            if !store.result.stocks.isEmpty {
                Section("股票 · \(store.result.stocks.count)") {
                    ForEach(store.result.stocks) { stock in
                        NavigationLink { DetailView(code: stock.code, name: stock.name).environmentObject(auth) } label: { stockRow(stock) }
                    }
                }
            }
            if !store.result.news.isEmpty {
                Section("新闻 · \(store.result.news.count)") {
                    ForEach(store.result.news) { news in newsRow(news) }
                }
            }
            if !store.result.notes.isEmpty {
                Section("笔记 · \(store.result.notes.count)") {
                    ForEach(store.result.notes) { note in VStack(alignment: .leading, spacing: 5) { Text(note.content).lineLimit(3); Text(note.tags.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }.padding(.vertical, 4) }
                }
            }
            if !store.result.marks.isEmpty {
                Section("新闻批注 · \(store.result.marks.count)") {
                    ForEach(store.result.marks) { mark in VStack(alignment: .leading, spacing: 5) { Text(mark.quote).lineLimit(3); if let note = mark.note, !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(.secondary) }; Text("\(mark.day ?? "") · \(mark.style ?? "批注")").font(.caption).foregroundStyle(.tertiary) }.padding(.vertical, 4) }
                }
            }
            if let error = store.error { Section { Text(error).font(.footnote).foregroundStyle(.secondary) } }
            if !query.isEmpty && !store.loading && store.result.stocks.isEmpty && store.result.news.isEmpty && store.result.notes.isEmpty && store.result.marks.isEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .overlay { if store.loading { ProgressView() } }
    }

    private func stockRow(_ stock: GlobalStockHit) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 3) { Text(stock.name).font(.headline); Text("\(stock.code) · \(stock.type ?? stock.tracked ?? "")").font(.caption.monospaced()).foregroundStyle(.secondary) }
            Spacer()
            VStack(alignment: .trailing, spacing: 3) { Text(stock.price.map { String(format: "%.2f", $0) } ?? "—").monospacedDigit(); Text(stock.pct.map { String(format: "%@%.2f%%", $0 > 0 ? "+" : "", $0) } ?? "—").font(.caption.monospacedDigit()).foregroundStyle((stock.pct ?? 0) >= 0 ? Tokens.up : Tokens.down) }
        }
    }

    @ViewBuilder private func newsRow(_ news: GlobalNewsHit) -> some View {
        if let raw = news.url, let url = URL(string: raw) {
            Link(destination: url) { newsLabel(news) }
        } else { newsLabel(news) }
    }

    private func newsLabel(_ news: GlobalNewsHit) -> some View {
        VStack(alignment: .leading, spacing: 5) { Text(news.title).foregroundStyle(.primary).lineLimit(3); Text([news.source, news.publishedAt].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary); if let summary = news.summary, !summary.isEmpty { Text(summary).font(.caption).foregroundStyle(.secondary).lineLimit(2) } }.padding(.vertical, 4)
    }
}
