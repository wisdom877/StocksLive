import SwiftUI

struct NoteItem: Decodable, Identifiable {
    let id: Int
    let content: String
    let createdAt: String?
    let code: String?
    let kind: String?
    let tags: [String]
    let stage: String?

    enum CodingKeys: String, CodingKey {
        case id, content, tags, kind, stage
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
        stage = try? c.decode(String.self, forKey: .stage)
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

private struct NoteSaveBody: Encodable {
    let content: String
    let tags: [String]
    let stockCode: String?
    let kind: String
    let stage: String
    let memo: String
    enum CodingKeys: String, CodingKey { case content, tags, kind, stage, memo; case stockCode = "stock_code" }
}

private struct AINoteBody: Encodable { let text: String }
private struct NoteCreated: Decodable { let id: Int }
private struct AINoteDraft: Decodable {
    let content: String
    let tags: [String]
    let stockCode: String?
    let stage: String?
    let memo: String?
    enum CodingKeys: String, CodingKey { case content, tags, stage, memo; case stockCode = "stock_code" }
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

private struct NoteEditorView: View {
    let note: NoteItem?
    let onSaved: () async -> Void
    @EnvironmentObject private var auth: AuthStore
    @Environment(\.dismiss) private var dismiss
    @State private var content: String
    @State private var tags: String
    @State private var code: String
    @State private var stage: String
    @State private var memo: String
    @State private var busy = false
    @State private var error: String?

    init(note: NoteItem?, onSaved: @escaping () async -> Void) {
        self.note = note
        self.onSaved = onSaved
        _content = State(initialValue: note?.content ?? "")
        _tags = State(initialValue: note?.tags.joined(separator: ", ") ?? "")
        _code = State(initialValue: note?.code ?? "")
        _stage = State(initialValue: note?.stage ?? "idea")
        _memo = State(initialValue: "")
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("内容") {
                    TextEditor(text: $content).frame(minHeight: 160)
                    HStack {
                        Button { Task { await generate() } } label: {
                            Label("AI 整理", systemImage: "sparkles")
                        }.disabled(busy || content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        Spacer()
                        if busy { ProgressView().controlSize(.small) }
                    }
                }
                Section("归档") {
                    TextField("标签，用逗号分隔", text: $tags)
                    TextField("关联股票代码", text: $code)
                    TextField("提醒 / 补充", text: $memo)
                    Picker("阶段", selection: $stage) {
                        Text("想法").tag("idea"); Text("计划").tag("plan"); Text("已完成").tag("done"); Text("复盘").tag("review")
                    }
                }
                if let error { Section { Text(error).font(.footnote).foregroundStyle(.red) } }
            }
            .navigationTitle(note == nil ? "新建笔记" : "编辑笔记")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("保存") { Task { await save() } }.disabled(busy || content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func generate() async {
        guard let token = auth.token else { return }
        busy = true; error = nil
        defer { busy = false }
        do {
            let draft: AINoteDraft = try await APIClient(token: token).post("api/v1/ai/note", body: AINoteBody(text: content), as: AINoteDraft.self)
            content = draft.content
            tags = draft.tags.joined(separator: ", ")
            code = draft.stockCode ?? code
            stage = draft.stage ?? stage
            memo = draft.memo ?? ""
        } catch { self.error = error.localizedDescription }
    }

    private func save() async {
        guard let token = auth.token else { return }
        busy = true; error = nil
        defer { busy = false }
        let tagList = tags.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        let body = NoteSaveBody(content: content, tags: tagList, stockCode: code.isEmpty ? nil : code, kind: note?.kind ?? "idea", stage: stage, memo: memo)
        do {
            if let note {
                let _: PatchOK = try await APIClient(token: token).patch("api/v1/notes/\(note.id)", body: body, as: PatchOK.self)
            } else {
                let created: NoteCreated = try await APIClient(token: token).post("api/v1/notes", body: body, as: NoteCreated.self)
                if !memo.isEmpty {
                    let _: PatchOK = try await APIClient(token: token).patch("api/v1/notes/\(created.id)", body: body, as: PatchOK.self)
                }
            }
            await onSaved()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

struct NotesView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = NotesStore()
    @State private var showEditor = false
    @State private var editing: NoteItem?
    @State private var deleting: NoteItem?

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
                    .contentShape(Rectangle())
                    .onTapGesture { editing = n }
                    .contextMenu {
                        Button("编辑", systemImage: "pencil") { editing = n }
                        Button("删除", systemImage: "trash", role: .destructive) { deleting = n }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .navigationTitle("笔记")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { editing = nil; showEditor = true } label: { Image(systemName: "square.and.pencil") }
                }
            }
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
            .sheet(isPresented: $showEditor) {
                NoteEditorView(note: nil) { await store.load(token: auth.token) }
                    .environmentObject(auth)
            }
            .sheet(item: $editing) { note in
                NoteEditorView(note: note) { await store.load(token: auth.token) }
                    .environmentObject(auth)
            }
            .confirmationDialog("删除这条笔记？", item: $deleting) { note in
                Button("删除", role: .destructive) {
                    Task {
                        guard let token = auth.token else { return }
                        let _: PatchOK? = try? await APIClient(token: token).delete("api/v1/notes/\(note.id)", as: PatchOK.self)
                        await store.load(token: token)
                    }
                }
                Button("取消", role: .cancel) {}
            }
        }
        .task { await store.load(token: auth.token) }
    }
}
