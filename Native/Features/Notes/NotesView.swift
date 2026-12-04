import SwiftUI

struct NoteItem: Decodable, Identifiable {
    let id: Int
    let content: String
    let createdAt: String?
    let code: String?
    let kind: String?
    let tags: [String]

    enum CodingKeys: String, CodingKey {
        case id, content, tags, kind
        case createdAt = "created_at"
        case code = "stock_code"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decode(Int.self, forKey: .id)) ?? Int.random(in: 1...Int.max)
        content = (try? c.decode(String.self, forKey: .content)) ?? ""
        createdAt = try? c.decode(String.self, forKey: .createdAt)
        code = try? c.decode(String.self, forKey: .code)
        kind = try? c.decode(String.self, forKey: .kind)
        if let arr = try? c.decode([String].self, forKey: .tags) {
            tags = arr
        } else if let s = try? c.decode(String.self, forKey: .tags) {
            tags = s.split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        } else {
            tags = []
        }
    }
}

struct NotesResp: Decodable {
    let items: [NoteItem]
    let tags: [String]

    enum CodingKeys: String, CodingKey { case items, tags }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = (try? c.decode([NoteItem].self, forKey: .items)) ?? []
        tags = (try? c.decode([String].self, forKey: .tags)) ?? []
    }
}

@MainActor
final class NotesStore: ObservableObject {
    @Published var query = ""
    @Published private(set) var items: [NoteItem] = []
    @Published private(set) var tags: [String] = []
    @Published private(set) var error: String?
    @Published private(set) var loading = false

    private var seq = 0

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        seq += 1
        let mine = seq
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        loading = items.isEmpty
        defer { if mine == seq { loading = false } }
        let path = q.isEmpty
            ? "api/v1/notes"
            : "api/v1/notes?q=\(q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q)"
        guard let d: NotesResp = try? await APIClient(token: token).get(path, as: NotesResp.self) else {
            if items.isEmpty { error = "笔记读取失败" }
            return
        }
        guard mine == seq else { return }
        items = d.items
        tags = d.tags
        error = nil
    }
}

struct NotesView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = NotesStore()

    var body: some View {
        NavigationStack {
            List {
                ForEach(store.items) { n in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(n.content)
                            .font(.system(size: 15))
                            .lineLimit(4)
                        HStack(spacing: 8) {
                            if let c = n.code, !c.isEmpty {
                                Text(c)
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(.secondary)
                            }
                            ForEach(n.tags.prefix(3), id: \.self) { t in
                                Text(t)
                                    .font(.system(size: 11, weight: .medium))
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background(Color.secondary.opacity(0.12), in: Capsule())
                            }
                            Spacer()
                            Text(String((n.createdAt ?? "").suffix(16)))
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .navigationTitle("笔记")
            .searchable(text: $store.query, prompt: "搜笔记内容")
            .refreshable { await store.load(token: auth.token) }
            .onChange(of: store.query) { _, _ in
                Task { await store.load(token: auth.token) }
            }
            .overlay {
                if store.loading { ProgressView() }
                else if store.items.isEmpty, let e = store.error {
                    Text(e).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 78) }
        .task { await store.load(token: auth.token) }
    }
}
