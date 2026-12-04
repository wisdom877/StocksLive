import SwiftUI

private struct TagsResponse: Decodable { let hot: [String]; let mine: [String] }
private struct TagStock: Decodable, Identifiable {
    let code: String; let name: String; let price: Double?; let pct: Double?; let purity: String?; let pinned: Bool?; let hidden: Bool?
    var id: String { code }
}
private struct TagBoardResponse: Decodable { let tag: String; let items: [TagStock]; let total: Int?; let hidden: Int?; let error: String? }
private struct TagMarkBody: Encodable { let code: String; let mark: String }
private struct TagOK: Decodable { let ok: Bool? }

struct TagsView: View {
    @EnvironmentObject private var auth: AuthStore
    @State private var mine: [String] = []
    @State private var hot: [String] = []
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                if !mine.isEmpty {
                    Section("我的标签") {
                        ForEach(mine, id: \.self) { tag in NavigationLink(tag) { TagStocksView(tag: tag).environmentObject(auth) } }
                    }
                }
                Section("热门板块") {
                    ForEach(hot.filter { !mine.contains($0) }, id: \.self) { tag in NavigationLink(tag) { TagStocksView(tag: tag).environmentObject(auth) } }
                }
                if let error { Section { Text(error).foregroundStyle(.secondary) } }
            }
            .listStyle(.insetGrouped).scrollContentBackground(.hidden)
            .navigationTitle("标签与板块")
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func load() async {
        guard let token = auth.token else { return }
        do { let result: TagsResponse = try await APIClient(token: token).get("api/v1/tags", as: TagsResponse.self); mine = result.mine; hot = result.hot; error = nil }
        catch { self.error = error.localizedDescription }
    }
}

private struct TagStocksView: View {
    let tag: String
    @EnvironmentObject private var auth: AuthStore
    @State private var result: TagBoardResponse?
    @State private var error: String?
    @State private var includeHidden = false

    var body: some View {
        List {
            if let result, let err = result.error { Section { Text(err).foregroundStyle(.secondary) } }
            if let result {
                Section("成分股 · \(result.total ?? result.items.count)") {
                    ForEach(result.items) { item in
                        NavigationLink { DetailView(code: item.code, name: item.name).environmentObject(auth) } label: {
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(item.name).font(.headline)
                                    Text("\(item.code) · \(item.purity ?? "")").font(.caption.monospaced()).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Text(item.price.map { String(format: "%.2f", $0) } ?? "—").monospacedDigit()
                                Text(item.pct.map { String(format: "%@%.2f%%", $0 > 0 ? "+" : "", $0) } ?? "—")
                                    .font(.caption.monospacedDigit())
                                    .foregroundStyle((item.pct ?? 0) >= 0 ? Tokens.up : Tokens.down)
                            }
                        }
                        .contextMenu {
                            Button(item.pinned == true ? "取消置顶" : "置顶", systemImage: "pin") { Task { await mark(item, action: item.pinned == true ? "none" : "pin") } }
                            Button(item.hidden == true ? "取消隐藏" : "隐藏", systemImage: item.hidden == true ? "eye" : "eye.slash") { Task { await mark(item, action: item.hidden == true ? "none" : "hide") } }
                        }
                    }
                }
                if (result.hidden ?? 0) > 0 {
                    Section { Toggle("包含已隐藏 · \(result.hidden ?? 0)", isOn: $includeHidden).onChange(of: includeHidden) { _, _ in Task { await load() } } }
                }
            }
            if let error { Section { Text(error).foregroundStyle(.secondary) } }
        }
        .listStyle(.plain).scrollContentBackground(.hidden)
        .navigationTitle(tag).navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }.task { await load() }
    }

    private func load() async {
        guard let token = auth.token else { return }
        let safeTag = encodedTag
        let hidden = includeHidden ? 1 : 0
        do { result = try await APIClient(token: token).get("api/v1/tags/\(safeTag)?limit=100&include_hidden=\(hidden)", as: TagBoardResponse.self); error = nil }
        catch { self.error = error.localizedDescription }
    }

    private func mark(_ item: TagStock, action: String) async {
        guard let token = auth.token else { return }
        let safeTag = encodedTag
        do { let _: TagOK = try await APIClient(token: token).post("api/v1/tags/\(safeTag)/mark", body: TagMarkBody(code: item.code, mark: action), as: TagOK.self); await load() }
        catch { self.error = error.localizedDescription }
    }

    private var encodedTag: String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        return tag.addingPercentEncoding(withAllowedCharacters: allowed) ?? tag
    }
}
