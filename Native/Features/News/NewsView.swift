import SwiftUI

struct NewsItem: Decodable, Identifiable {
    let id: Int
    let title: String
    let summary: String?
    let source: String?
    let day: String?
    let category: String?
    let level: String?

    enum CodingKeys: String, CodingKey {
        case id, title, summary, source, day, category, level
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decode(Int.self, forKey: .id)) ?? Int.random(in: 1...Int.max)
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        summary = try? c.decode(String.self, forKey: .summary)
        source = try? c.decode(String.self, forKey: .source)
        day = try? c.decode(String.self, forKey: .day)
        category = try? c.decode(String.self, forKey: .category)
        level = try? c.decode(String.self, forKey: .level)
    }
}

struct NewsResp: Decodable {
    let items: [NewsItem]
    let days: [String]

    enum CodingKeys: String, CodingKey { case items, days }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = (try? c.decode([NewsItem].self, forKey: .items)) ?? []
        days = (try? c.decode([String].self, forKey: .days)) ?? []
    }
}

@MainActor
final class NewsStore: ObservableObject {
    @Published private(set) var items: [NewsItem] = []
    @Published private(set) var days: [String] = []
    @Published var day: String = ""
    @Published private(set) var error: String?
    @Published private(set) var loading = false

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        if items.isEmpty { loading = true }
        defer { loading = false }
        let path = day.isEmpty
            ? "api/v1/news"
            : "api/v1/news?day=\(day.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? day)"
        guard let d: NewsResp = try? await APIClient(token: token).get(path, as: NewsResp.self) else {
            if items.isEmpty { error = "新闻读取失败" }
            return
        }
        items = d.items
        days = d.days
        error = nil
    }
}

struct NewsView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = NewsStore()

    var body: some View {
        NavigationStack {
            List {
                if !store.days.isEmpty {
                    Section {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                chip("全部", on: store.day.isEmpty) { store.day = "" }
                                ForEach(store.days.prefix(12), id: \.self) { d in
                                    chip(String(d.suffix(5)), on: store.day == d) { store.day = d }
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }

                ForEach(store.items) { n in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(n.title)
                            .font(.system(size: 15, weight: .medium))
                            .lineLimit(3)
                        if let s = n.summary, !s.isEmpty {
                            Text(s)
                                .font(.system(size: 13))
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                        }
                        HStack(spacing: 8) {
                            if let c = n.category, !c.isEmpty { tag(c) }
                            if let s = n.source, !s.isEmpty {
                                Text(s).font(.system(size: 11)).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text(n.day ?? "").font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .navigationTitle("新闻")
            .refreshable { await store.load(token: auth.token) }
            .overlay {
                if store.loading { ProgressView() }
                else if store.items.isEmpty, let e = store.error {
                    Text(e).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .task { await store.load(token: auth.token) }
        .onChange(of: store.day) { _, _ in
            Task { await store.load(token: auth.token) }
        }
    }

    private func chip(_ t: String, on: Bool, tap: @escaping () -> Void) -> some View {
        Button {
            Haptic.select()
            tap()
        } label: {
            Text(t)
                .font(.system(size: 12, weight: on ? .semibold : .regular))
                .padding(.horizontal, 12).padding(.vertical, 6)
                .glassCapsule(on ? .standard : .clear)
                .foregroundStyle(on ? Color.primary : Color.secondary)
        }
        .buttonStyle(.plain)
    }

    private func tag(_ t: String) -> some View {
        Text(t)
            .font(.system(size: 11, weight: .medium))
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(Color.secondary.opacity(0.12), in: Capsule())
    }
}
