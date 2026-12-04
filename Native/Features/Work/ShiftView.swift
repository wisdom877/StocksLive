import SwiftUI

private struct ShiftType: Decodable, Identifiable {
    let id: Int
    let name: String
    let short: String
    let start: String
    let end: String
    let kind: String
    let duration: Int
    let breaks: [[String]]
    let modes: [Int]
    enum CodingKeys: String, CodingKey { case id, name, short, start, end, kind, breaks, modes; case duration = "dur_min" }
}

private struct ShiftRoster: Decodable, Identifiable {
    let id: Int
    let name: String
    let pattern: [Int]
    let startDate: String
    let effectiveFrom: String
    let endDate: String?
    enum CodingKeys: String, CodingKey { case id, name, pattern; case startDate = "start_date"; case effectiveFrom = "effective_from"; case endDate = "end_date" }
}

private struct ShiftResponse: Decodable {
    let types: [ShiftType]
    let rosters: [ShiftRoster]
    let overrides: [String: Int]
}
private struct ShiftOK: Decodable { let ok: Bool? }

private struct ShiftTypeBody: Encodable {
    let name: String
    let short: String
    let start: String
    let end: String
    let kind: String
    let duration: Int
    let breaks: [[String]]
    let modes: [Int]
    let crossDay: Int
    enum CodingKeys: String, CodingKey { case name, short, start, end, kind, breaks, modes; case duration = "dur_min"; case crossDay = "cross_day" }
}

private struct ShiftRosterBody: Encodable {
    let name: String
    let pattern: [Int]
    let startDate: String
    let effectiveFrom: String
    let endDate: String
    enum CodingKeys: String, CodingKey { case name, pattern; case startDate = "start_date"; case effectiveFrom = "effective_from"; case endDate = "end_date" }
}
private struct ShiftOverrideBody: Encodable { let shiftId: Int?; enum CodingKeys: String, CodingKey { case shiftId = "shift_id" } }

@MainActor
private final class ShiftStore: ObservableObject {
    @Published private(set) var types: [ShiftType] = []
    @Published private(set) var rosters: [ShiftRoster] = []
    @Published private(set) var overrides: [String: Int] = [:]
    @Published var error: String?
    @Published var busy = false

    func load(token: String?) async {
        guard let token else { return }
        busy = true
        defer { busy = false }
        do {
            let data: ShiftResponse = try await APIClient(token: token).get("api/v1/work/shift", as: ShiftResponse.self)
            types = data.types; rosters = data.rosters; overrides = data.overrides; error = nil
        } catch { self.error = error.localizedDescription }
    }

    func saveType(id: Int?, body: ShiftTypeBody, token: String?) async {
        guard let token else { return }
        do {
            if let id { let _: ShiftOK = try await APIClient(token: token).patch("api/v1/work/shift/types/\(id)", body: body, as: ShiftOK.self) }
            else { let _: ShiftOK = try await APIClient(token: token).post("api/v1/work/shift/types", body: body, as: ShiftOK.self) }
            await load(token: token)
        } catch { self.error = error.localizedDescription }
    }

    func saveRoster(id: Int?, body: ShiftRosterBody, token: String?) async {
        guard let token else { return }
        do {
            if let id { let _: ShiftOK = try await APIClient(token: token).patch("api/v1/work/shift/rosters/\(id)", body: body, as: ShiftOK.self) }
            else { let _: ShiftOK = try await APIClient(token: token).post("api/v1/work/shift/rosters", body: body, as: ShiftOK.self) }
            await load(token: token)
        } catch { self.error = error.localizedDescription }
    }

    func setOverride(day: String, shiftId: Int?, token: String?) async {
        guard let token else { return }
        do {
            let _: ShiftOK = try await APIClient(token: token).put("api/v1/work/shift/overrides/\(day)", body: ShiftOverrideBody(shiftId: shiftId), as: ShiftOK.self)
            await load(token: token)
        } catch { self.error = error.localizedDescription }
    }

    func deleteType(_ type: ShiftType, token: String?) async {
        guard let token else { return }
        do { let _: ShiftOK = try await APIClient(token: token).delete("api/v1/work/shift/types/\(type.id)", as: ShiftOK.self); await load(token: token) }
        catch { self.error = error.localizedDescription }
    }

    func deleteRoster(_ roster: ShiftRoster, token: String?) async {
        guard let token else { return }
        do { let _: ShiftOK = try await APIClient(token: token).delete("api/v1/work/shift/rosters/\(roster.id)", as: ShiftOK.self); await load(token: token) }
        catch { self.error = error.localizedDescription }
    }
}

struct ShiftView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = ShiftStore()
    @State private var selectedDay = Date()
    @State private var editType: ShiftType?
    @State private var addType = false
    @State private var addRoster = false
    @State private var deleteType: ShiftType?
    @State private var deleteRoster: ShiftRoster?

    private var dayString: String { Self.dayFormatter.string(from: selectedDay) }
    private static let dayFormatter: DateFormatter = { let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "Asia/Shanghai"); f.dateFormat = "yyyy-MM-dd"; return f }()

    var body: some View {
        List {
            dateSection
            typeSection
            rosterSection
            errorSection
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .navigationTitle("班次与排班")
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { Task { await store.load(token: auth.token) } } label: { Image(systemName: "arrow.clockwise") } } }
        .task { await store.load(token: auth.token) }
        .refreshable { await store.load(token: auth.token) }
        .sheet(isPresented: $addType) { ShiftTypeEditor(type: nil) { id, body in Task { await store.saveType(id: id, body: body, token: auth.token) } } }
        .sheet(item: $editType) { type in ShiftTypeEditor(type: type) { id, body in Task { await store.saveType(id: id, body: body, token: auth.token) } } }
        .sheet(isPresented: $addRoster) { ShiftRosterEditor { id, body in Task { await store.saveRoster(id: id, body: body, token: auth.token) } } }
        .confirmationDialog("删除此班次类型？", isPresented: Binding(get: { deleteType != nil }, set: { if !$0 { deleteType = nil } })) {
            if let type = deleteType { Button("删除", role: .destructive) { Task { await store.deleteType(type, token: auth.token) }; deleteType = nil } }
            Button("取消", role: .cancel) {}
        }
        .confirmationDialog("删除这张轮转表？", isPresented: Binding(get: { deleteRoster != nil }, set: { if !$0 { deleteRoster = nil } })) {
            if let roster = deleteRoster { Button("删除", role: .destructive) { Task { await store.deleteRoster(roster, token: auth.token) }; deleteRoster = nil } }
            Button("取消", role: .cancel) {}
        }
    }

    private var dateSection: some View {
        Section("日期班次") {
            DatePicker("选择日期", selection: $selectedDay, displayedComponents: .date)
            HStack(spacing: 8) {
                shiftChip("按排班", selected: store.overrides[dayString] == nil) { Task { await store.setOverride(day: dayString, shiftId: nil, token: auth.token) } }
                ForEach(store.types) { type in shiftTypeChip(type) }
            }
            selectedShiftLabel
        }
    }

    private var typeSection: some View {
        Section {
            ForEach(store.types) { type in typeRow(type) }
        } header: {
            HStack { Text("班次类型"); Spacer(); Button { addType = true } label: { Label("添加", systemImage: "plus") } }
        }
    }

    private var rosterSection: some View {
        Section {
            ForEach(store.rosters) { roster in rosterRow(roster) }
        } header: {
            HStack { Text("轮转表"); Spacer(); Button { addRoster = true } label: { Label("添加", systemImage: "plus") } }
        } footer: {
            Text("轮转序列使用上方班次 ID，0 表示休息。单日调整会覆盖轮转表；选择「按排班」可清除覆盖。")
        }
    }

    @ViewBuilder private var errorSection: some View {
        if let error = store.error { Section { Text(error).font(.footnote).foregroundStyle(.secondary) } }
    }

    @ViewBuilder private var selectedShiftLabel: some View {
        if let id = store.overrides[dayString], let type = store.types.first(where: { $0.id == id }) {
            Label("\(type.name) · \(type.start)–\(type.end)", systemImage: "calendar.badge.clock").font(.subheadline).foregroundStyle(.secondary)
        } else {
            Text("此日期沿用轮转排班").font(.subheadline).foregroundStyle(.secondary)
        }
    }

    private func shiftTypeChip(_ type: ShiftType) -> some View {
        shiftChip(type.short, selected: store.overrides[dayString] == type.id) {
            Task { await store.setOverride(day: dayString, shiftId: type.id, token: auth.token) }
        }
    }

    private func typeRow(_ type: ShiftType) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(type.name)  ·  \(type.short)").font(.headline)
                Text(type.kind == "off" ? "休息" : "\(type.start)–\(type.end) · \(type.duration / 60) 小时").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            Spacer()
            Button { editType = type } label: { Image(systemName: "pencil") }.buttonStyle(.bordered)
            Button(role: .destructive) { deleteType = type } label: { Image(systemName: "trash") }.buttonStyle(.bordered)
        }.padding(.vertical, 3)
    }

    private func rosterRow(_ roster: ShiftRoster) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text(roster.name).font(.headline)
                Text("生效 \(roster.effectiveFrom) · 轮转 \(roster.pattern.map(String.init).joined(separator: " / "))").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            Spacer()
            Button(role: .destructive) { deleteRoster = roster } label: { Image(systemName: "trash") }.buttonStyle(.bordered)
        }.padding(.vertical, 3)
    }

    private func shiftChip(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).font(.caption.weight(.medium)).padding(.horizontal, 10).padding(.vertical, 7).background(selected ? Color.accentColor.opacity(0.18) : Color.secondary.opacity(0.10), in: Capsule()) }
            .buttonStyle(.plain)
    }
}

private struct ShiftTypeEditor: View {
    let type: ShiftType?
    let save: (Int?, ShiftTypeBody) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var short: String
    @State private var start: String
    @State private var end: String
    @State private var duration: String
    @State private var kind: String
    @State private var breaks: String

    init(type: ShiftType?, save: @escaping (Int?, ShiftTypeBody) -> Void) {
        self.type = type; self.save = save
        _name = State(initialValue: type?.name ?? "")
        _short = State(initialValue: type?.short ?? "")
        _start = State(initialValue: type?.start ?? "09:00")
        _end = State(initialValue: type?.end ?? "18:00")
        _duration = State(initialValue: String(type?.duration ?? 540))
        _kind = State(initialValue: type?.kind ?? "shift")
        _breaks = State(initialValue: (type?.breaks ?? []).map { $0.joined(separator: "-") }.joined(separator: ","))
    }

    var body: some View {
        NavigationStack {
            Form {
                TextField("班次名称", text: $name)
                TextField("简称（最多 2 字）", text: $short)
                Picker("类型", selection: $kind) { Text("常规班").tag("shift"); Text("长日班").tag("long"); Text("休息").tag("off") }
                if kind != "off" {
                    TextField("开始 HH:MM", text: $start)
                    TextField("结束 HH:MM", text: $end)
                    TextField("时长（分钟）", text: $duration).keyboardType(.numberPad)
                    TextField("休息段：12:00-13:00", text: $breaks)
                }
            }
            .navigationTitle(type == nil ? "新增班次" : "编辑班次")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("保存") { submit() }.disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || (kind != "off" && Int(duration) == nil)) }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func submit() {
        let pairs = breaks.split(separator: ",").compactMap { item -> [String]? in let values = item.split(separator: "-").map(String.init); return values.count == 2 ? values : nil }
        let body = ShiftTypeBody(name: name, short: short, start: start, end: end, kind: kind, duration: kind == "off" ? 0 : (Int(duration) ?? 540), breaks: pairs, modes: type?.modes ?? [], crossDay: end <= start ? 1 : 0)
        save(type?.id, body); dismiss()
    }
}

private struct ShiftRosterEditor: View {
    let save: (Int?, ShiftRosterBody) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var pattern = "1,2,0,0"
    @State private var startDate = ShiftViewDay.today
    @State private var effectiveFrom = ShiftViewDay.today
    @State private var endDate = ""

    var body: some View {
        NavigationStack {
            Form {
                TextField("轮转名称", text: $name)
                TextField("轮转班次 ID（逗号分隔，0=休）", text: $pattern)
                    .font(.system(.body, design: .monospaced))
                TextField("第 1 天日期 YYYY-MM-DD", text: $startDate)
                TextField("生效日期 YYYY-MM-DD", text: $effectiveFrom)
                TextField("结束日期（可空）", text: $endDate)
            }
            .navigationTitle("新增轮转表")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") { let ids = pattern.split(separator: ",").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }; save(nil, ShiftRosterBody(name: name, pattern: ids, startDate: startDate, effectiveFrom: effectiveFrom, endDate: endDate)); dismiss() }
                        .disabled(name.isEmpty || pattern.split(separator: ",").isEmpty)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

private enum ShiftViewDay {
    static var today: String { let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian); f.timeZone = TimeZone(identifier: "Asia/Shanghai"); f.dateFormat = "yyyy-MM-dd"; return f.string(from: Date()) }
}
