import SwiftUI

private struct CalendarFeedResponse: Decodable {
    let today: String
    let events: [CalendarEvent]
}

private struct CalendarEvent: Decodable, Identifiable {
    let day: String
    let time: String?
    let kind: String?
    let title: String
    let note: String?
    let weekday: String?
    let eventId: Int?
    let manual: Bool?
    let auto: Bool?
    let tag: String?

    var identity: String { "\(day)|\(time ?? "")|\(title)" }
    var id: String { identity }
    var isManual: Bool { manual == true }
    var idValue: Int? { eventId }

    enum CodingKeys: String, CodingKey { case day, time, kind, title, note, weekday, manual, auto, tag; case eventId = "id" }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        day = (try? c.decode(String.self, forKey: .day)) ?? ""
        time = try? c.decode(String.self, forKey: .time)
        kind = try? c.decode(String.self, forKey: .kind)
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        note = try? c.decode(String.self, forKey: .note)
        weekday = try? c.decode(String.self, forKey: .weekday)
        eventId = try? c.decode(Int.self, forKey: .eventId)
        manual = try? c.decode(Bool.self, forKey: .manual)
        auto = try? c.decode(Bool.self, forKey: .auto)
        tag = try? c.decode(String.self, forKey: .tag)
    }
}

private struct CalendarNewsBody: Encodable {
    let day: String
    let category = "日程"
    let title: String
    let body: String
    let source = "manual"
    let tag: String
}

private struct CalendarHideBody: Encodable { let day: String; let title: String }
private struct CalendarParseBody: Encodable { let text: String }
private struct CalendarParsedResponse: Decodable { let items: [CalendarDraft] }
private struct CalendarDraft: Decodable, Identifiable {
    var id = UUID()
    var day: String
    var title: String
    var note: String?
    var tag: String?
    enum CodingKeys: String, CodingKey { case day, title, note, tag }
}
private struct CalendarOK: Decodable { let ok: Bool? }

@MainActor
private final class CalendarStore: ObservableObject {
    @Published private(set) var events: [CalendarEvent] = []
    @Published private(set) var today = ""
    @Published private(set) var loading = false
    @Published var error: String?

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        loading = events.isEmpty
        defer { loading = false }
        do {
            let response: CalendarFeedResponse = try await APIClient(token: token).get("api/v1/feed", as: CalendarFeedResponse.self)
            today = response.today
            events = response.events.sorted {
                if $0.day != $1.day { return $0.day < $1.day }
                return ($0.time ?? "99:99") < ($1.time ?? "99:99")
            }
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    func save(_ event: CalendarEvent?, day: String, title: String, tag: String, note: String, token: String?) async throws {
        guard let token else { return }
        let api = APIClient(token: token)
        let body = CalendarNewsBody(day: day, title: title, body: note, tag: tag)
        if let event, event.isManual, let id = event.idValue {
            let _: CalendarOK = try await api.patch("api/v1/news/\(id)", body: body, as: CalendarOK.self)
        } else {
            let _: CalendarOK = try await api.post("api/v1/news", body: body, as: CalendarOK.self)
        }
        await load(token: token)
    }

    func delete(_ event: CalendarEvent, token: String?) async throws {
        guard let token, let id = event.idValue else { return }
        let _: CalendarOK = try await APIClient(token: token).delete("api/v1/news/\(id)", as: CalendarOK.self)
        await load(token: token)
    }

    func hide(_ event: CalendarEvent, token: String?) async throws {
        guard let token else { return }
        let _: CalendarOK = try await APIClient(token: token).post("api/v1/events/hide", body: CalendarHideBody(day: event.day, title: event.title), as: CalendarOK.self)
        await load(token: token)
    }

    func parse(_ text: String, token: String?) async throws -> [CalendarDraft] {
        guard let token else { return [] }
        let result: CalendarParsedResponse = try await APIClient(token: token).post("api/v1/events/parse", body: CalendarParseBody(text: text), as: CalendarParsedResponse.self)
        return result.items
    }
}

/// 原网页「日程」顶栏入口：按日期展示未来事件，手动日程可增改删，系统日程可隐藏。
struct CalendarView: View {
    @EnvironmentObject private var auth: AuthStore
    @StateObject private var store = CalendarStore()
    @State private var selectedDay: String?
    @State private var editing: CalendarEvent?
    @State private var adding = false
    @State private var showingBatch = false
    @State private var choosingAddMode = false
    @State private var expandedFuture = false
    @State private var message: String?

    private var shownEvents: [CalendarEvent] {
        let items = selectedDay.map { d in store.events.filter { $0.day == d } } ?? store.events
        guard selectedDay == nil, !expandedFuture, let today = store.today,
              let end = CalendarDay.add(today, 6) else { return items }
        return items.filter { $0.day <= end }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                eventCard
                if let error = store.error { Text(error).font(.footnote).foregroundStyle(.secondary).padding(.horizontal, 8) }
            }
            .padding(.horizontal, 4).padding(.top, 4).padding(.bottom, 20)
        }
        .overlay { if store.loading { ProgressView() } }
        .refreshable { await store.load(token: auth.token) }
        .task { await store.load(token: auth.token) }
        .confirmationDialog("添加日程", isPresented: $choosingAddMode, titleVisibility: .visible) {
            Button("单条") { adding = true }
            Button("批量识别") { showingBatch = true }
            Button("取消", role: .cancel) {}
        }
        .sheet(isPresented: $adding) { CalendarEditSheet(store: store, event: nil, initialDay: store.today, auth: auth) }
        .sheet(item: $editing) { event in CalendarEditSheet(store: store, event: event, initialDay: event.day, auth: auth) }
        .sheet(isPresented: $showingBatch) { CalendarBatchSheet(store: store, auth: auth) }
        .alert("日程", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) { Button("好", role: .cancel) {} } message: { Text(message ?? "") }
    }

    private var eventCard: some View {
        VStack(spacing: 0) {
            HStack(alignment: .bottom) {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text(store.today.isEmpty ? "日程" : "\(Int(store.today.dropFirst(5).prefix(2)) ?? 0) 月")
                        .font(.system(size: 15, weight: .semibold))
                    if store.today.count >= 4 { Text(String(store.today.prefix(4))).font(.system(size: 11, design: .rounded)).foregroundStyle(.secondary) }
                }
                Spacer()
                Text("今天 \(store.events.filter { $0.day == store.today }.count) 场 · 共 \(store.events.count) 场")
                    .font(.system(size: 10.5)).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 2).padding(.top, 8).padding(.bottom, 6)

            if let selectedDay {
                HStack {
                    Text("只看 \(String(selectedDay.suffix(5))) 这天").font(.system(size: 12)).foregroundStyle(.secondary)
                    Spacer()
                    Button("看全部日程") { self.selectedDay = nil }.font(.system(size: 12))
                }
                .padding(.vertical, 8)
                .overlay(alignment: .bottom) { Divider() }
            }

            if shownEvents.isEmpty {
                Text(selectedDay == nil ? "未来还没有日程，点下面的按钮加一条" : "这一天没有日程")
                    .font(.system(size: 12.5)).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity).padding(.vertical, 30)
            } else {
                ForEach(groupedEvents, id: \.day) { group in
                    VStack(spacing: 0) {
                        HStack(spacing: 6) {
                            Text(groupLabel(group.day)).font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(group.day == store.today ? .primary : .secondary)
                            Text(String(group.day.suffix(5))).font(.system(size: 10.5)).foregroundStyle(.tertiary)
                            Spacer()
                            Text("\(group.events.count) 条").font(.system(size: 10)).foregroundStyle(.tertiary)
                        }
                        .padding(.horizontal, 2).padding(.top, 9).padding(.bottom, 3)
                        ForEach(group.events, id: \.identity) { event in
                            if group.events.first?.identity != event.identity { Divider().padding(.leading, 2) }
                            Button { editing = event } label: { eventRow(event) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                if selectedDay == nil, !expandedFuture, store.events.contains(where: { $0.day > (CalendarDay.add(store.today, 6) ?? "") }) {
                    Button { withAnimation(.snappy) { expandedFuture = true } } label: {
                        Label("还有更远的日程", systemImage: "chevron.down")
                            .font(.system(size: 11.5)).foregroundStyle(.secondary).frame(maxWidth: .infinity).frame(height: 38)
                    }
                    .buttonStyle(.plain).overlay(alignment: .top) { Divider() }
                }
            }
            Button { choosingAddMode = true } label: {
                Label("添加日程", systemImage: "plus")
                    .font(.system(size: 12)).foregroundStyle(.secondary).frame(maxWidth: .infinity).frame(height: 42)
            }
            .buttonStyle(.plain).overlay(alignment: .top) {
                Rectangle().stroke(style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    .foregroundStyle(Color.primary.opacity(0.15)).frame(height: 1)
            }
        }
        .padding(.horizontal, 12).padding(.top, 4)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
        .shadow(color: .black.opacity(0.05), radius: 8, y: 3)
    }

    private var groupedEvents: [CalendarEventGroup] {
        let dict = Dictionary(grouping: shownEvents, by: \.day)
        return dict.keys.sorted().map { CalendarEventGroup(day: $0, events: dict[$0] ?? []) }
    }

    private func eventRow(_ event: CalendarEvent) -> some View {
        HStack(spacing: 8) {
            Text(event.time?.isEmpty == false ? event.time! : "全天")
                .font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary).frame(width: 36, alignment: .leading)
            Text(event.kind ?? "日程").font(.system(size: 10.5, weight: .medium)).foregroundStyle(.secondary).frame(minWidth: 28)
            Text(event.title).font(.system(size: 13.5)).lineLimit(1).foregroundStyle(.primary)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.system(size: 9, weight: .medium)).foregroundStyle(.tertiary)
        }
        .padding(.vertical, 9).padding(.horizontal, 2)
        .contentShape(Rectangle())
    }

    private func groupLabel(_ day: String) -> String {
        if day == store.today { return "今天" }
        if day == CalendarDay.add(store.today, 1) { return "明天" }
        return CalendarDay.weekday(day)
    }
}

private struct CalendarEventGroup { let day: String; let events: [CalendarEvent] }

private enum CalendarDay {
    static func add(_ value: String, _ days: Int) -> String? {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = TimeZone(secondsFromGMT: 0)
        var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        guard let date = f.date(from: value), let result = calendar.date(byAdding: .day, value: days, to: date) else { return nil }
        return f.string(from: result)
    }
    static func weekday(_ value: String) -> String {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = TimeZone(secondsFromGMT: 0)
        f.locale = Locale(identifier: "zh_CN")
        guard let d = f.date(from: value), let symbols = f.weekdaySymbols else { return "日程" }
        var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return symbols[calendar.component(.weekday, from: d) - 1]
    }
}

private struct CalendarEditSheet: View {
    @ObservedObject var store: CalendarStore
    let event: CalendarEvent?
    let auth: AuthStore
    @Environment(\.dismiss) private var dismiss
    @State private var day: Date
    @State private var title: String
    @State private var tag: String
    @State private var note: String
    @State private var busy = false
    @State private var error: String?

    init(store: CalendarStore, event: CalendarEvent?, initialDay: String, auth: AuthStore) {
        self.store = store; self.event = event; self.auth = auth
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"
        _day = State(initialValue: f.date(from: initialDay) ?? .now)
        _title = State(initialValue: event?.title ?? "")
        _tag = State(initialValue: event?.tag ?? event?.kind ?? "日程")
        _note = State(initialValue: event?.note == "手动添加" ? "" : (event?.note ?? ""))
    }

    private let tags = ["日程", "财报", "美联储", "数据", "会议", "政策", "解禁", "期权"]
    var body: some View {
        NavigationStack {
            Form {
                DatePicker("日期", selection: $day, displayedComponents: .date)
                TextField("内容", text: $title).textInputAutocapitalization(.never)
                Picker("标签", selection: $tag) { ForEach(tags, id: \.self) { Text($0).tag($0) } }
                TextField("备注（可选）", text: $note, axis: .vertical).lineLimit(2...4)
                if let error { Text(error).font(.footnote).foregroundStyle(.red) }
                if let event, !event.isManual {
                    Section { Text("系统日程不可编辑，可选择隐藏此日程。") }
                }
            }
            .navigationTitle(event == nil ? "添加日程" : event?.isManual == true ? "编辑日程" : "系统日程")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") { Task { await save() } }.disabled(busy || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || (event != nil && event?.isManual != true))
                }
                if event != nil && event?.isManual != true {
                    ToolbarItem(placement: .bottomBar) {
                        Button("隐藏此日程", role: .destructive) { Task { await hide() } }
                    }
                }
                if event?.isManual == true {
                    ToolbarItem(placement: .bottomBar) { Button("删除", role: .destructive) { Task { await delete() } } }
                }
            }
            .overlay { if busy { ProgressView() } }
        }
        .presentationDetents([.medium, .large])
    }

    private func dayString() -> String { let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; return f.string(from: day) }
    private func save() async {
        busy = true; defer { busy = false }
        do { try await store.save(event, day: dayString(), title: title.trimmingCharacters(in: .whitespacesAndNewlines), tag: tag, note: note, token: auth.token); dismiss() }
        catch { self.error = error.localizedDescription }
    }
    private func hide() async {
        guard let event else { return }; busy = true; defer { busy = false }
        do { try await store.hide(event, token: auth.token); dismiss() } catch { self.error = error.localizedDescription }
    }
    private func delete() async {
        guard let event else { return }; busy = true; defer { busy = false }
        do { try await store.delete(event, token: auth.token); dismiss() } catch { self.error = error.localizedDescription }
    }
}

private struct CalendarBatchSheet: View {
    @ObservedObject var store: CalendarStore
    let auth: AuthStore
    @Environment(\.dismiss) private var dismiss
    @State private var raw = ""
    @State private var drafts: [CalendarDraft] = []
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("粘贴一段话，按里面的日期自动拆成日程") {
                    TextEditor(text: $raw).frame(minHeight: 100)
                    Button("识别") { Task { await parse() } }.disabled(busy || raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if !drafts.isEmpty {
                    Section("识别到 \(drafts.count) 个日期") {
                        ForEach($drafts) { $draft in
                            TextField("日期（YYYY-MM-DD）", text: $draft.day)
                            TextField("内容", text: $draft.title)
                            TextField("标签", text: Binding(get: { draft.tag ?? "日程" }, set: { draft.tag = $0 }))
                        }
                        .onDelete { drafts.remove(atOffsets: $0) }
                    }
                }
                if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            }
            .navigationTitle("批量识别日程")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("添加全部（\(drafts.count)）") { Task { await save() } }.disabled(busy || drafts.isEmpty) }
            }
            .overlay { if busy { ProgressView() } }
        }
        .presentationDetents([.large])
    }

    private func parse() async {
        busy = true; defer { busy = false }
        do { drafts = try await store.parse(raw, token: auth.token); if drafts.isEmpty { error = "没有识别到日期，换个写法试试" } }
        catch { self.error = error.localizedDescription }
    }
    private func save() async {
        busy = true; defer { busy = false }
        var count = 0
        for item in drafts where !item.day.isEmpty && !item.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            do { try await store.save(nil, day: item.day, title: item.title, tag: item.tag ?? "日程", note: item.note ?? "", token: auth.token); count += 1 }
            catch { self.error = error.localizedDescription }
        }
        if count > 0 { dismiss() }
    }
}
