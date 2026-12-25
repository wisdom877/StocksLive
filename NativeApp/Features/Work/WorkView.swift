import SwiftUI

/// 工作：安排/专注/班表（widget/work 同口径）+ AI 创建（ai/exec，机制不动）。
struct WorkView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var segment = 0
    @State private var data: JSONValue = .null
    @State private var aiText = ""
    @State private var aiReply: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 12) {
                    Picker("工作", selection: $segment) {
                        Text("安排").tag(0); Text("专注").tag(1); Text("班表").tag(2)
                    }.pickerStyle(.segmented)
                    aiCard
                    if segment == 0 { arrange }
                    else if segment == 1 { focus }
                    else { shift }
                }.padding(16)
            }
            .background(DS.background(scheme))
            .navigationTitle("工作")
            .refreshable { await load() }
            .task { await load() }
        }
    }
    private var aiCard: some View {
        GlassCard { VStack(alignment: .leading, spacing: 8) {
            HStack {
                TextField("AI 创建：明早九点开会…", text: $aiText)
                    .textFieldStyle(.roundedBorder)
                Button(busy ? "…" : "创建") { Task { await runAI() } }
                    .buttonStyle(.borderedProminent).disabled(busy || aiText.isEmpty)
            }
            if let aiReply { Text(aiReply).font(.caption).foregroundStyle(.secondary) }
        } }
    }
    private var arrange: some View {
        let a = data["arrange"]
        return GlassCard { VStack(alignment: .leading, spacing: 10) {
            Text("今日安排").font(.headline)
            Text("待办 \(Int(a["todo"].num ?? 0)) · 已完成 \(Int(a["done"].num ?? 0)) · 逾期 \(Int(a["overdue"].num ?? 0))")
                .font(.caption).foregroundStyle(.secondary)
            ForEach(Array(a.firstArray(["items", "list"]).enumerated()), id: \.offset) { _, it in
                HStack {
                    Image(systemName: (it["done"].num ?? 0) > 0 ? "checkmark.circle.fill" : "circle")
                        .foregroundStyle(DS.accent)
                    VStack(alignment: .leading) {
                        Text(it["title"].str ?? it["text"].str ?? "—")
                        if let t = it["time"].str ?? it["due"].str {
                            Text(t).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }.frame(minHeight: 44)
            }
            if a.firstArray(["items", "list"]).isEmpty {
                Text("暂无安排").foregroundStyle(.secondary)
            }
        } }
    }
    private var focus: some View {
        let f = data["focus"]
        return GlassCard { VStack(alignment: .leading, spacing: 10) {
            Text("专注").font(.headline)
            Text(f["title"].str ?? f["mode"].str ?? "未在专注")
                .font(.title3.weight(.semibold))
            if let step = f["step"].str ?? f["current"].str {
                Text(step).foregroundStyle(.secondary)
            }
            if let end = f["end"].str ?? f["ends_at"].str {
                Label("结束 \(end)", systemImage: "timer").font(.caption)
            }
            if let next = f["next"].str {
                Text("下一步：\(next)").font(.caption).foregroundStyle(.secondary)
            }
        } }
    }
    private var shift: some View {
        let s = data["shift"]
        return GlassCard { VStack(alignment: .leading, spacing: 10) {
            Text("班表").font(.headline)
            Text(s["today"].str ?? s["label"].str ?? "今日无班").font(.title3.weight(.semibold))
            ForEach(Array(s["week"].arr.enumerated()), id: \.offset) { _, d in
                HStack {
                    Text(d["day"].str ?? d["date"].str ?? "").frame(width: 72, alignment: .leading)
                    Text(d["label"].str ?? d["short"].str ?? "休息").foregroundStyle(.secondary)
                    Spacer()
                }.frame(minHeight: 32)
            }
        } }
    }
    private func load() async {
        if let v = try? await APIClient.shared.getJSON("widget/work") { data = v }
    }
    private func runAI() async {
        busy = true; defer { busy = false }
        do {
            let r = try await APIClient.shared.post("ai/exec", body: ["text": aiText])
            aiReply = r["reply"].str ?? "已处理"
            aiText = ""; await load()
        } catch { aiReply = "AI 创建失败，检查登录配对后重试" }
    }
}
