import Foundation
import Combine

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
        } catch {
            Haptic.tap()
        }
    }

    var pending: [WorkTask] { tasks.filter { !$0.isDone } }
    var finished: [WorkTask] { tasks.filter { $0.isDone } }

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
