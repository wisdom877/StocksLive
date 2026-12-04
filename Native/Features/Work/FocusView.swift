import SwiftUI

private struct FocusStep: Codable, Identifiable {
    var id: String { "\(title)-\(anchor)-\(minutes)" }
    var title: String
    var minutes: Int
    var anchor: String
    var note: String?

    enum CodingKeys: String, CodingKey { case title, minutes, anchor, note }
}

private struct FocusMode: Decodable, Identifiable {
    let id: Int
    let name: String
    let note: String?
    let ringEachStep: Int?
    let auto: Int?
    let days: [Int]?
    let shifts: [Int]?
    let dkind: String?
    let steps: [FocusStep]
    let total: Int?

    enum CodingKeys: String, CodingKey {
        case id, name, note, auto, days, shifts, dkind, steps, total
        case ringEachStep = "ring_each_step"
    }
}

private struct FocusRun: Decodable {
    let id: Int
    let modeId: Int
    let modeName: String
    let stepIndex: Int
    let startedAt: String
    let curStart: String
    let snapshot: [FocusStep]

    enum CodingKeys: String, CodingKey {
        case id, snapshot
        case modeId = "mode_id"
        case modeName = "mode_name"
        case stepIndex = "step_idx"
        case startedAt = "started_at"
        case curStart = "cur_start"
    }
}

private struct FocusResponse: Decodable {
    let modes: [FocusMode]
    let run: FocusRun?
}

private struct FocusRunResponse: Decodable { let run: FocusRun? }
private struct FocusOK: Decodable { let ok: Bool? }

private struct FocusModeBody: Encodable {
    let name: String
    let note: String
    let ringEachStep: Int
    let steps: [FocusStep]
    let auto: Int
    let days: [Int]
    let shifts: [Int]
    let dkind: String

    enum CodingKeys: String, CodingKey {
        case name, note, steps, auto, days, shifts, dkind
        case ringEachStep = "ring_each_step"
    }
}

@MainActor
private final class FocusStore: ObservableObject {
    @Published private(set) var modes: [FocusMode] = []
    @Published private(set) var run: FocusRun?
    @Published private(set) var loading = false
    @Published var error: String?

    func load(token: String?) async {
        guard let token else { return }
        loading = true
        defer { loading = false }
        do {
            let result: FocusResponse = try await APIClient(token: token).get("api/v1/work/focus", as: FocusResponse.self)
            modes = result.modes
            run = result.run
            error = nil
        } catch {
            self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    func save(id: Int?, body: FocusModeBody, token: String?) async {
        guard let token else { return }
        do {
            if let id {
                let _: FocusOK = try await APIClient(token: token).patch("api/v1/work/focus/modes/\(id)", body: body, as: FocusOK.self)
            } else {
                let _: FocusOK = try await APIClient(token: token).post("api/v1/work/focus/modes", body: body, as: FocusOK.self)
            }
            await load(token: token)
        } catch {
            self.error = error.localizedDescription
        }
    }

    func start(_ mode: FocusMode, token: String?) async {
        guard let token else { return }
        do {
            let body = FocusStartBody(modeId: mode.id, plan: "shift")
            let result: FocusRunResponse = try await APIClient(token: token).post("api/v1/work/focus/runs", body: body, as: FocusRunResponse.self)
            run = result.run
            await load(token: token)
        } catch {
            self.error = error.localizedDescription
        }
    }

    func updateRun(_ fields: FocusRunPatch, token: String?) async {
        guard let token, let run else { return }
        do {
            let result: FocusRunResponse = try await APIClient(token: token).patch("api/v1/work/focus/runs/\(run.id)", body: fields, as: FocusRunResponse.self)
            self.run = result.run
            await load(token: token)
        } catch {
            self.error = error.localizedDescription
        }
    }

    func delete(_ mode: FocusMode, token: String?) async {
        guard let token else { return }
        do {
            let _: FocusOK = try await APIClient(token: token).delete("api/v1/work/focus/modes/\(mode.id)", as: FocusOK.self)
            await load(token: token)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct FocusStartBody: Encodable { let modeId: Int; let plan: String; enum CodingKeys: String, CodingKey { case plan; case modeId = "mode_id" } }
private struct FocusRunPatch: Encodable { let stepIndex: Int?; let status: String?; let curStart: String?; enum CodingKeys: String, CodingKey { case status; case stepIndex = "step_idx"; case curStart = "cur_start" } }

struct FocusView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = FocusStore()
    @State private var editing: FocusMode?
    @State private var adding = false
    @State private var deleteTarget: FocusMode?

    var body: some View {
        List {
            runningSection
            modesSection
            errorSection
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .navigationTitle("专注")
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { Task { await store.load(token: auth.token) } } label: { Image(systemName: "arrow.clockwise") } } }
        .refreshable { await store.load(token: auth.token) }
        .task { await store.load(token: auth.token) }
        .sheet(isPresented: $adding) { FocusModeEditor(mode: nil) { id, body in Task { await store.save(id: id, body: body, token: auth.token) } } }
        .sheet(item: $editing) { mode in FocusModeEditor(mode: mode) { id, body in Task { await store.save(id: id, body: body, token: auth.token) } } }
        .confirmationDialog("删除专注模式？", isPresented: Binding(get: { deleteTarget != nil }, set: { if !$0 { deleteTarget = nil } })) {
            if let mode = deleteTarget { Button("删除", role: .destructive) { Task { await store.delete(mode, token: auth.token) }; deleteTarget = nil } }
            Button("取消", role: .cancel) {}
        } message: { Text("删除模板不会删除已经完成的专注记录。") }
    }

    @ViewBuilder private var runningSection: some View {
        if let run = store.run { Section("正在专注") { runningCard(run) } }
    }

    private var modesSection: some View {
        Section {
            ForEach(store.modes) { mode in modeRow(mode) }
        } header: {
            HStack { Text("专注模式"); Spacer(); Button { adding = true } label: { Label("新建", systemImage: "plus") }.font(.subheadline) }
        }
    }

    @ViewBuilder private var errorSection: some View {
        if let error = store.error { Section { Text(error).font(.footnote).foregroundStyle(.secondary) } }
    }

    private func modeRow(_ mode: FocusMode) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(mode.name).font(.headline)
                    Text("\(mode.steps.count) 步 · \(mode.total ?? mode.steps.reduce(0) { $0 + $1.minutes }) 分钟").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if (mode.auto ?? 0) != 0 { Label("自动", systemImage: "bell.badge").font(.caption).foregroundStyle(.secondary) }
            }
            if let note = mode.note, !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(.secondary) }
            ForEach(Array(mode.steps.enumerated()), id: \.offset) { item in stepRow(number: item.offset + 1, step: item.element) }
            HStack {
                Button { Task { await store.start(mode, token: auth.token) } } label: { Label("开始", systemImage: "play.fill") }.buttonStyle(.borderedProminent)
                Button("编辑") { editing = mode }.buttonStyle(.bordered)
                Button(role: .destructive) { deleteTarget = mode } label: { Image(systemName: "trash") }.buttonStyle(.bordered)
            }
        }
        .padding(.vertical, 6)
    }

    private func stepRow(number: Int, step: FocusStep) -> some View {
        HStack(spacing: 8) {
            Text(String(number)).font(.caption.monospacedDigit()).foregroundStyle(.secondary).frame(width: 18)
            Text(step.title).font(.subheadline)
            Spacer()
            Text("\(step.anchor) · \(step.minutes) 分钟").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
        }
    }

    private func runningCard(_ run: FocusRun) -> some View {
        let index = min(max(0, run.stepIndex), max(0, run.snapshot.count - 1))
        let step = run.snapshot.indices.contains(index) ? run.snapshot[index] : nil
        return VStack(alignment: .leading, spacing: 10) {
            HStack { Text(run.modeName).font(.headline); Spacer(); Text("第 \(index + 1) / \(max(1, run.snapshot.count)) 步").font(.caption).foregroundStyle(.secondary) }
            if let step {
                Text(step.title).font(.title3.weight(.semibold))
                Text("\(step.minutes) 分钟 · \(step.anchor)").font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(remainingText(step: step, run: run, now: context.date))
                        .font(.system(size: 32, weight: .light, design: .rounded).monospacedDigit())
                        .foregroundStyle(.primary)
                }
            }
            HStack {
                Button("结束") { Task { await store.updateRun(FocusRunPatch(stepIndex: nil, status: "quit", curStart: nil), token: auth.token) } }.buttonStyle(.bordered)
                Spacer()
                Button(index + 1 >= run.snapshot.count ? "完成专注" : "完成此步") {
                    let next = min(index + 1, run.snapshot.count - 1)
                    Task { await store.updateRun(FocusRunPatch(stepIndex: next, status: index + 1 >= run.snapshot.count ? "done" : nil, curStart: index + 1 >= run.snapshot.count ? nil : Self.timestamp), token: auth.token) }
                }.buttonStyle(.borderedProminent)
            }
        }
        .padding(.vertical, 4)
    }

    private static var timestamp: String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Shanghai")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter.string(from: Date())
    }

    private func remainingText(step: FocusStep, run: FocusRun, now: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Shanghai")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        let start = formatter.date(from: run.curStart) ?? formatter.date(from: run.startedAt) ?? now
        let remaining = max(0, step.minutes * 60 - Int(now.timeIntervalSince(start)))
        return String(format: "%02d:%02d", remaining / 60, remaining % 60)
    }
}

private struct FocusModeEditor: View {
    let mode: FocusMode?
    let save: (Int?, FocusModeBody) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var note: String
    @State private var stepLines: String
    @State private var ring: Bool
    @State private var auto: Bool

    init(mode: FocusMode?, save: @escaping (Int?, FocusModeBody) -> Void) {
        self.mode = mode
        self.save = save
        _name = State(initialValue: mode?.name ?? "")
        _note = State(initialValue: mode?.note ?? "")
        _stepLines = State(initialValue: (mode?.steps ?? [FocusStep(title: "专注", minutes: 25, anchor: "09:00")]).map { "\($0.title),\($0.minutes),\($0.anchor)" }.joined(separator: "\n"))
        _ring = State(initialValue: (mode?.ringEachStep ?? 1) != 0)
        _auto = State(initialValue: (mode?.auto ?? 0) != 0)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("模式") {
                    TextField("名称", text: $name)
                    TextField("备注", text: $note)
                    Toggle("每步提醒", isOn: $ring)
                    Toggle("到点自动开始", isOn: $auto)
                }
                Section("步骤") {
                    Text("每行填写：步骤名,分钟数,开始时间。时间格式 HH:MM。")
                        .font(.caption).foregroundStyle(.secondary)
                    TextField("专注,25,09:00\n休息,5,09:25", text: $stepLines, axis: .vertical)
                        .lineLimit(4...10)
                        .font(.system(.body, design: .monospaced))
                }
            }
            .navigationTitle(mode == nil ? "新建专注模式" : "编辑专注模式")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("保存") { submit() }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || parsedSteps.isEmpty) }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private var parsedSteps: [FocusStep] {
        stepLines.split(whereSeparator: \.isNewline).enumerated().compactMap { index, line in
            let fields = line.split(separator: ",", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
            guard fields.count >= 2, let minutes = Int(fields[1]), minutes > 0 else { return nil }
            return FocusStep(title: fields[0], minutes: minutes, anchor: fields.count > 2 ? fields[2] : "09:00")
        }
    }

    private func submit() {
        let body = FocusModeBody(name: name.trimmingCharacters(in: .whitespacesAndNewlines), note: note,
                                 ringEachStep: ring ? 1 : 0, steps: parsedSteps, auto: auto ? 1 : 0,
                                 days: mode?.days ?? [], shifts: mode?.shifts ?? [], dkind: mode?.dkind ?? "")
        save(mode?.id, body)
        dismiss()
    }
}
