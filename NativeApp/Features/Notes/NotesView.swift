import SwiftUI

/// 笔记：记录/分析/批注 + 今日梳理 + 顶部 AI 输入（保留现版信息架构）。
struct NotesView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var segment = 0
    @State private var items: [JSONValue] = []
    @State private var input = ""
    @State private var expanded = false
    private var kinds: [(String, String)] {
        [("记录", "note"), ("分析", "analysis"), ("批注", "mark")]
    }
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    Picker("笔记", selection: $segment) {
                        ForEach(0..<3, id: \.self) { Text(kinds[$0].0).tag($0) }
                    }.pickerStyle(.segmented)
                    summaryCard
                    inputCard
                    ForEach(Array(filtered.enumerated()), id: \.offset) { _, it in
                        GlassCard { VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(it["stage"].str ?? it["kind"].str ?? kinds[segment].0)
                                    .font(.caption).foregroundStyle(.secondary)
                                Spacer()
                                Text(String((it["created_at"].str ?? it["time"].str ?? "").prefix(16)))
                                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                            }
                            Text(it["content"].str ?? it["text"].str ?? it["quote"].str ?? "")
                                .font(.body).textSelection(.enabled)
                            if let note = it["note"].str, !note.isEmpty {
                                Text(note).font(.callout).foregroundStyle(DS.accent)
                            }
                        } }
                    }
                    if filtered.isEmpty {
                        ContentUnavailableView("暂无\(kinds[segment].0)", systemImage: "note.text",
                            description: Text("上方输入即可添加"))
                    }
                }.padding(16)
            }
            .background(DS.background(scheme))
            .navigationTitle("笔记")
            .refreshable { await load() }
            .task { await load() }
            .onChange(of: segment) { Task { await load() } }
        }
    }
    private var filtered: [JSONValue] { items }
    private var summaryCard: some View {
        GlassCard { VStack(alignment: .leading, spacing: 6) {
            Button {
                withAnimation(.snappy) { expanded.toggle() }
            } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("今日梳理").font(.caption).foregroundStyle(.secondary)
                        Text("今天共 \(items.count) 条\(kinds[segment].0)")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                    }
                    Spacer()
                    Image(systemName: expanded ? "chevron.up" : "chevron.down")
                        .foregroundStyle(.secondary)
                }
            }.buttonStyle(.plain)
            if expanded {
                ForEach(Array(items.prefix(5).enumerated()), id: \.offset) { _, it in
                    Text("· " + String((it["content"].str ?? it["text"].str ?? "").prefix(60)))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        } }
    }
    private var inputCard: some View {
        GlassCard { HStack {
            TextField(segment == 2 ? "写批注…" : "记录 / 问 AI…", text: $input)
                .textFieldStyle(.roundedBorder)
            Button("保存") { Task { await save() } }
                .buttonStyle(.borderedProminent).disabled(input.isEmpty)
        } }
    }
    private func load() async {
        let kind = kinds[segment].1
        if let v = try? await APIClient.shared.getJSON("notes?kind=\(kind)&limit=100") {
            items = v.firstArray(["items", "notes", "list", "data"])
        }
    }
    private func save() async {
        let body: [String: Any] = ["content": input, "kind": kinds[segment].1]
        if (try? await APIClient.shared.post("notes", body: body)) != nil {
            input = ""; await load()
        }
    }
}
