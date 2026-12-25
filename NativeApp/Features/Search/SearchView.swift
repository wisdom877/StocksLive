import SwiftUI

/// 搜索：个股/新闻/记录（global-search）。
struct SearchView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var query = ""
    @State private var results: [JSONValue] = []
    var body: some View {
        NavigationStack {
            List(results.indices, id: \.self) { i in
                let r = results[i]
                VStack(alignment: .leading, spacing: 4) {
                    Text(r["title"].str ?? r["name"].str ?? r["text"].str ?? "—")
                    HStack {
                        if let c = r["code"].str { Text(c) }
                        if let t = r["type"].str ?? r["kind"].str { Text(t) }
                    }.font(.caption).foregroundStyle(.secondary)
                }.frame(minHeight: 44)
            }
            .background(DS.background(scheme))
            .navigationTitle("搜索")
            .searchable(text: $query, prompt: "个股 / 新闻 / 记录")
            .onSubmit(of: .search) { Task { await search() } }
            .overlay {
                if results.isEmpty {
                    ContentUnavailableView("搜索", systemImage: "magnifyingglass",
                        description: Text("输入关键词后回车"))
                }
            }
        }
    }
    private func search() async {
        let q = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? query
        if let v = try? await APIClient.shared.getJSON("global-search?q=\(q)") {
            results = v.firstArray(["items", "results", "list", "data"])
            if results.isEmpty {
                for key in ["stocks", "news", "notes"] { results += v[key].arr }
            }
        }
    }
}
