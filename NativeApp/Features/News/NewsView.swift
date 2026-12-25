import SwiftUI

/// 新闻：总结/资讯分段、原文 sheet、划词批注（系统文本选择+存批注）。
struct NewsView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var segment = 0
    @State private var digest: JSONValue = .null
    @State private var feed: [JSONValue] = []
    @State private var selected: IdentifiedJSON?
    @State private var day = ""
    @State private var days: [String] = []

    var body: some View {
            ScrollView {
                VStack(spacing: 12) {
                    WebSeg(items:["总结","资讯"], sel:$segment)
                    ScrollView(.horizontal, showsIndicators:false) { HStack(spacing:8) {
                        chip("全部", day.isEmpty) { day=""; Task{await load()} }
                        ForEach(days, id:\.self) { d in chip(String(d.suffix(5)), day==d) { day=d; Task{await load()} } }
                    } }
                    if segment == 0 { digestCard } else { feedList }
                }.padding(.horizontal,16).padding(.top,4)
            }
            .refreshable { await load() }
            .task { await load() }
            .sheet(item: $selected) { item in ArticleSheet(item: item.value) }
    }
    private var digestCard: some View {
        let blocks = digest.firstArray(["blocks", "sections", "items"])
        let text = digest["content"].str ?? digest["text"].str ?? digest["summary"].str
        return VStack(spacing: 12) {
            if let text, !text.isEmpty {
                GlassCard { Text(text).font(.body).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading) }
            }
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                GlassCard { VStack(alignment: .leading, spacing: 8) {
                    if let t = b["title"].str { Text(t).font(.headline) }
                    ForEach(Array(b.firstArray(["items", "lines"]).enumerated()), id: \.offset) { _, line in
                        Button { selected = IdentifiedJSON(value: line) } label: {
                            Text(line["title"].str ?? line["text"].str ?? line.str ?? "")
                                .font(.body).foregroundStyle(.primary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .multilineTextAlignment(.leading)
                        }.buttonStyle(.plain).frame(minHeight: 44)
                    }
                    if let t = b["text"].str { Text(t).textSelection(.enabled) }
                } }
            }
            if text == nil && blocks.isEmpty {
                ContentUnavailableView("暂无总结", systemImage: "newspaper",
                    description: Text("下拉刷新，或检查登录配对"))
            }
        }
    }
    private var feedList: some View {
        VStack(spacing: 12) {
            ForEach(Array(feed.enumerated()), id: \.offset) { _, it in
                Button { selected = IdentifiedJSON(value: it) } label: {
                    GlassCard { VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(it["source"].str ?? "").font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            Text(String((it["time"].str ?? it["created_at"].str ?? "").prefix(16)))
                                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        }
                        Text(it["title"].str ?? it["text"].str ?? "")
                            .font(.body).foregroundStyle(.primary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .multilineTextAlignment(.leading)
                    } }
                }.buttonStyle(.plain)
            }
            if feed.isEmpty {
                ContentUnavailableView("暂无资讯", systemImage: "newspaper",
                    description: Text("下拉刷新"))
            }
        }
    }
    private func chip(_ t:String,_ on:Bool,_ act:@escaping ()->Void) -> some View {
        Button(t, action:act).font(.system(size:12.5, weight:on ? .semibold : .regular))
            .padding(.horizontal,12).frame(height:28)
            .background(on ? DS.card(scheme) : .clear, in:Capsule())
            .foregroundStyle(DS.text(scheme))
    }
    private func load() async {
        let q = day.isEmpty ? "" : "?frm=\(day)&to=\(day)"
        if let v = try? await APIClient.shared.getJSON("digest\(q)") {
            let items = v.firstArray(["items"])
            digest = items.first ?? v
        }
        let nq = day.isEmpty ? "news" : "news?day=\(day)"
        if let v = try? await APIClient.shared.getJSON(nq) {
            feed = v.firstArray(["items", "news", "list", "data"])
            let ds = v["days"].arr.compactMap { $0.str ?? $0["day"].str }
            if !ds.isEmpty { days = ds }
        }
    }
}

struct IdentifiedJSON: Identifiable {
    let value: JSONValue
    var id: String { (value["id"].str ?? value["title"].str ?? "x") + (value["time"].str ?? "") }
}

struct ArticleSheet: View {
    let item: JSONValue
    @State private var note = ""
    @State private var saved = false
    var body: some View {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text(item["title"].str ?? "新闻原文")
                        .font(.title3.weight(.semibold)).textSelection(.enabled)
                    Text(item["content"].str ?? item["text"].str ?? item["summary"].str ?? "")
                        .font(.body).lineSpacing(6).textSelection(.enabled)
                    Divider()
                    Text("批注").font(.headline)
                    TextField("写下想法，长按正文可选中复制…", text: $note, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                    Button(saved ? "已保存" : "存批注") { Task { await save() } }
                        .buttonStyle(.borderedProminent).disabled(note.isEmpty || saved)
                }.padding(16)
            }
            .navigationTitle("原文")
            .navigationBarTitleDisplayMode(.inline)
            .presentationDragIndicator(.visible)
        }
    }
    private func save() async {
        let body: [String: Any] = ["content": note, "kind": "mark",
                                   "quote": item["title"].str ?? ""]
        if (try? await APIClient.shared.post("notes", body: body)) != nil { saved = true }
    }
}
