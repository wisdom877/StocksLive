import SwiftUI

@MainActor
final class SearchStore: ObservableObject {
    @Published var query = ""
    @Published private(set) var items: [SearchItem] = []
    @Published private(set) var searching = false

    private var seq = 0

    func run(token: String?) async {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let token, q.count >= 1 else { items = []; return }
        seq += 1
        let mine = seq
        searching = true
        defer { if mine == seq { searching = false } }
        guard let d: SearchResp = try? await APIClient(token: token)
            .get("api/v1/search?q=\(q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q)", as: SearchResp.self)
        else { return }
        if mine == seq { items = d.items }
    }
}

struct SearchView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = SearchStore()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                ForEach(store.items) { it in
                    NavigationLink {
                        DetailView(code: it.code, name: it.name)
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(it.name).font(.system(size: 15, weight: .medium))
                                Text(it.code)
                                    .font(.system(size: 12, design: .monospaced))
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if let p = it.price, p > 0 {
                                Text(String(format: "%.2f", p))
                                    .font(.system(size: 15, weight: .medium, design: .rounded))
                                    .monospacedDigit()
                                if let pct = it.pct {
                                    Text(String(format: "%@%.2f%%", pct > 0 ? "+" : "", pct))
                                        .font(.system(size: 12, design: .rounded))
                                        .monospacedDigit()
                                        .foregroundStyle(pct > 0 ? Tokens.up : (pct < 0 ? Tokens.down : Tokens.flat))
                                        .frame(width: 66, alignment: .trailing)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("搜索")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }
                }
            }
            .searchable(text: $store.query, placement: .navigationBarDrawer(displayMode: .always), prompt: "代码 / 名称 / 拼音")
            .onChange(of: store.query) { _, _ in
                Task { await store.run(token: auth.token) }
            }
            .overlay {
                if store.searching { ProgressView() }
            }
        }
    }
}
