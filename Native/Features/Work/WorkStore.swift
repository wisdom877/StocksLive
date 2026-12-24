import Foundation
import Combine
import WidgetKit

@MainActor
final class WorkStore: ObservableObject {
    @Published private(set) var tasks: [WorkTask] = []
    @Published private(set) var types: [WorkType] = []
    @Published private(set) var daily: [DailyReminder] = []
    @Published private(set) var today: String = ""
    @Published private(set) var error: String?
    @Published private(set) var loading = false
    @Published private(set) var busyId: Int?

    private var typeName: [Int: String] = [:]

    func name(for typeId: Int?) -> String {
        guard let t = typeId else { return "日程" }
        return typeName[t] ?? "日程"
    }

    func load(token: String?) async {
        guard let token, !token.isEmpty else { return }
        if tasks.isEmpty { loading = true }
        defer { loading = false }
        do {
            let d: WorkResp = try await APIClient(token: token).get("api/v1/work", as: WorkResp.self)
            tasks = d.tasks
            types = d.types
            daily = d.daily.filter { $0.on ?? true }
            today = d.today ?? WorkStore.dateString(Date())
            typeName = Dictionary(uniqueKeysWithValues: d.types.map { ($0.id, $0.name) })
            error = nil
            syncWidget()
        } catch {
            if tasks.isEmpty {
                self.error = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }

    func toggle(_ task: WorkTask, token: String?) async {
        guard let token, busyId == nil else { return }
        busyId = task.id
        defer { busyId = nil }
        do {
            let body = ["done": task.isDone ? 0 : 1]
            _ = try await APIClient(token: token)
                .patch("api/v1/work/tasks/\(task.id)", body: body, as: PatchOK.self)
            Haptic.select()
            if let i = tasks.firstIndex(where: { $0.id == task.id }) {
                tasks[i] = WorkTask(copying: tasks[i], done: body["done"] ?? 0)
            }
            // 勾掉 / 恢复一条后小组件的下一提醒也要跟着变，别等下次 load
            syncWidget()
        } catch {
            Haptic.tap()
        }
    }

    var pending: [WorkTask] { tasks.filter { !$0.isDone } }
    var finished: [WorkTask] { tasks.filter { $0.isDone } }

    /// 把提醒一半写进小组件快照：下一条未完成任务 + 今日待办数。
    /// 下一条取未来最近的一条；全都过期了取最近过期那条（小组件显示已到时）。
    private func syncWidget() {
        let now = Date()
        let dated = pending
            .compactMap { task in Self.parseDueAt(task.dueAt).map { (task: task, at: $0) } }
            .sorted { $0.at < $1.at }
        let next = dated.first { $0.at >= now } ?? dated.last
        let todayKey = today.isEmpty ? WorkStore.dateString(now) : today
        let todayPending = pending.filter { String($0.dueAt.prefix(10)) == todayKey }.count
        let changed = WidgetSnapshot.write { s in
            s.nextTitle = next?.task.title
            s.nextAt = next?.at
            s.todayPending = todayPending
        }
        if changed { WidgetCenter.shared.reloadAllTimelines() }
    }

    /// due_at 是服务端墙钟字符串，主体格式 "yyyy-MM-dd HH:mm"
    /// （WorkView 按 suffix(11) 显示、WebViewController 按 prefix(16) 解析），
    /// 这里按 Asia/Shanghai 还原，并容忍带秒 / T 分隔 / 只有日期的写法。
    static func parseDueAt(_ raw: String) -> Date? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        let formats = ["yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm",
                       "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm",
                       "yyyy-MM-dd"]
        for format in formats {
            let f = DateFormatter()
            f.calendar = Calendar(identifier: .gregorian)
            f.locale = Locale(identifier: "en_US_POSIX")
            f.timeZone = TimeZone(identifier: "Asia/Shanghai")
            f.dateFormat = format
            f.isLenient = false
            if let date = f.date(from: s) { return date }
        }
        return nil
    }

    static func dateString(_ d: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: d)
    }
}

struct PatchOK: Decodable { let ok: Bool? }

extension WorkTask {
    init(copying t: WorkTask, done: Int) {
        self.init(id: t.id, typeId: t.typeId, title: t.title, note: t.note,
                  dueAt: t.dueAt, done: done, head: t.head)
    }

    init(id: Int, typeId: Int?, title: String, note: String?,
         dueAt: String, done: Int?, head: String?) {
        self.id = id
        self.typeId = typeId
        self.title = title
        self.note = note
        self.dueAt = dueAt
        self.done = done
        self.head = head
    }
}
