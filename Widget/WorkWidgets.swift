import WidgetKit
import SwiftUI
import AppIntents

// MARK: - 工作页小组件（安排 / 专注 / 班表）
//
// 显示工作页三个 tab 的信息，数据来自服务端 GET /widget/work（契约见
// Shared/WidgetWorkAPI.swift）。每个小组件右上角有 AI 按钮，点开 App 直达
// AI 助手创建输入（stockslive://ai）；点主体进工作页对应 tab
// （stockslive://work?tab=sch|focus|shift）。
//
// token 三通道，按顺序解析：
//   1. App Group 的 widget.deviceToken —— App 打开时自动配对写入，零配置主通道；
//   2. 小组件自己 UserDefaults.standard 的 token —— 手填配对码换来的存这里；
//   3. 配置参数 pairCode（长按小组件 → 编辑手填）调 redeem 换 token。
// 拉取成功把原始 JSON 缓存进 group + 自己 defaults；失败用缓存并标更新时间；
// 无 token 无缓存显示「打开日刊自动同步」+ AI 按钮，不做死占位。
//
// 刷新：15 分钟一刷；专注结束 / 开始、下一安排时刻前另加 entry 让状态准时翻面，
// 倒计时本身交给 Text(timerInterval:) 由系统逐秒走。
// 配色中性黑白灰（浅白 / 深近黑），蓝 #0071e3 只给 AI 按钮和强调。

// MARK: - 数据模型（契约字段，全部可选容错；时间是北京时间墙钟字符串）

struct WorkPayload: Codable {
    var ok: Bool?
    var now: String?
    var today: String?
    var schedule: Schedule?
    var focus: Focus?
    var shift: Shift?

    struct Schedule: Codable {
        var pending_today: Int?
        var done_today: Int?
        var overdue: Int?
        var items: [Item]?
        var next: Next?

        struct Item: Codable {
            var title: String?
            var at: String?
            var type: String?
            var done: Bool?
        }

        struct Next: Codable {
            var title: String?
            var at: String?
        }
    }

    struct Focus: Codable {
        /// running / planned / upcoming / none
        var state: String?
        var mode: String?
        var step: String?
        /// 步骤下标（按 0 起算，展示时 +1）
        var step_idx: Int?
        var total_steps: Int?
        var ends_at: String?
        var starts_at: String?
        var next_step: String?
    }

    struct Shift: Codable {
        var today: Day?
        var active: Active?
        var next: Next?

        struct Day: Codable {
            var name: String?
            var short: String?
            var start: String?
            var end: String?
            var kind: String?
            var rest: Bool?
        }

        struct Active: Codable {
            var name: String?
            var short: String?
            var start: String?
            var end: String?
            var kind: String?
            var rest: Bool?
            var day: String?
            /// 跨夜延续到今天的班次
            var continued: Bool?
        }

        struct Next: Codable {
            var day: String?
            var name: String?
            var short: String?
            var start: String?
        }
    }
}

// MARK: - 配置（可选配对码，手填兜底）

struct WorkWidgetIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "日刊小组件"
    static var description = IntentDescription("一般不用填：打开一次日刊 App 登录后会自动配对同步。仍无数据时，可在日刊「设置 → 设备与推送」生成配对码填到这里。")

    @Parameter(title: "配对码（可选）", default: "")
    var pairCode: String
}

// MARK: - 时间线

struct WorkEntry: TimelineEntry {
    let date: Date
    let payload: WorkPayload?
    /// 数据的实际更新时刻（缓存时间）；无数据时为 nil
    let updatedAt: Date?
    /// 本次没拉到新数据、用的是缓存，视图要标更新时间
    let stale: Bool
    /// 无数据时的失败原因（如配对码兑换失败），视图显示给老大看
    var notice: String? = nil
}

struct WorkProvider: AppIntentTimelineProvider {
    typealias Entry = WorkEntry
    typealias Intent = WorkWidgetIntent

    func placeholder(in context: Context) -> WorkEntry {
        WorkLoader.cachedEntry()
    }

    func snapshot(for configuration: WorkWidgetIntent, in context: Context) async -> WorkEntry {
        // 画廊预览只读缓存，不联网等结果；没缓存就如实显示同步引导
        WorkLoader.cachedEntry()
    }

    func timeline(for configuration: WorkWidgetIntent, in context: Context) async -> Timeline<WorkEntry> {
        // 直接等 load 完成：之前的 4 秒竞速会 cancelAll 掐死正在飞的
        // redeem 请求（服务器实测扩展 redeem 从未到达、配对码未被消耗）。
        // 单请求 5 秒超时封顶，redeem+拉数据最坏约 10 秒，timeline 时限内。
        let entry = await WorkLoader.load(pairCode: configuration.pairCode)
        let now = entry.date

        // 状态翻面时刻：专注结束 / 开始、下一安排到点。各加一个 entry，
        // 到点系统自动重渲染同一份数据（倒计时翻「已到时」之类），不等下一轮刷新。
        var boundaries: [Date] = []
        if let payload = entry.payload {
            for text in [payload.focus?.ends_at, payload.focus?.starts_at,
                         payload.schedule?.next?.at] {
                if let date = WorkTime.parse(text),
                   date > now.addingTimeInterval(30),
                   date < now.addingTimeInterval(3 * 3600) {
                    boundaries.append(date)
                }
            }
        }
        boundaries.sort()
        var picked: [Date] = []
        for date in boundaries where picked.last.map({ date.timeIntervalSince($0) > 60 }) ?? true {
            picked.append(date)
            if picked.count >= 3 { break }
        }

        var entries = [entry]
        for date in picked {
            entries.append(WorkEntry(date: date.addingTimeInterval(5),
                                     payload: entry.payload,
                                     updatedAt: entry.updatedAt,
                                     stale: entry.stale))
        }

        // 默认 15 分钟一刷；最近的翻面时刻在 15 分钟内就提前到它之后 20 秒刷，
        // 专注一结束小组件立刻换下一步，不用干等。
        var reloadAt = now.addingTimeInterval(entry.payload == nil ? 5 * 60 : 15 * 60)
        if let first = picked.first, first < reloadAt {
            reloadAt = max(first.addingTimeInterval(20), now.addingTimeInterval(60))
        }
        return Timeline(entries: entries, policy: .after(reloadAt))
    }
}

// MARK: - 数据加载（token 三通道 + 缓存）

enum WorkLoader {
    /// 上次成功 redeem 用的配对码，避免每次刷新都拿同一个（多半一次性的）码去换
    private static let pairCodeUsedKey = "widget.pairCodeUsed"

    static func load(pairCode rawCode: String?) async -> WorkEntry {
        let now = Date()
        let group = WidgetWorkAPI.groupDefaults
        let own = UserDefaults.standard

        // App 刚打开顺手写过缓存（45 秒内）就直接用，三个小组件不用各拉一遍
        if let cache = bestCache(group: group, own: own),
           now.timeIntervalSince(cache.at) < 45,
           let payload = decode(cache.data) {
            return WorkEntry(date: now, payload: payload, updatedAt: cache.at, stale: false)
        }

        let code = rawCode?.trimmingCharacters(in: .whitespacesAndNewlines)
        let usableCode = (code?.isEmpty == false) ? code : nil
        let usedCode = own.string(forKey: pairCodeUsedKey)

        var token: String?
        var notice: String?
        // 手填了新配对码 = 老大明确要重新配对，优先换，换不到再退回已有 token
        if let usableCode, usableCode != usedCode {
            token = await redeemAndStore(code: usableCode, group: group, own: own)
            if token == nil {
                notice = "配对码兑换失败：可能已过期或网络不通，重新生成一个再填"
            }
        }
        if token == nil {
            token = nonEmpty(group?.string(forKey: WidgetWorkAPI.tokenKey))
                ?? nonEmpty(own.string(forKey: WidgetWorkAPI.tokenKey))
        }
        // 没有任何 token 但填过码（比如 token 被清过）：再拿码换一次
        if token == nil, let usableCode {
            token = await redeemAndStore(code: usableCode, group: group, own: own)
        }

        if let token {
            switch await fetch(token: token, group: group, own: own) {
            case .fresh(let payload):
                return WorkEntry(date: now, payload: payload, updatedAt: now, stale: false)
            case .unauthorized:
                // token 已失效：清掉它（App 下次打开会自动重新配对），
                // 手里有配对码就当场再换一个重试一次
                if own.string(forKey: WidgetWorkAPI.tokenKey) == token {
                    own.removeObject(forKey: WidgetWorkAPI.tokenKey)
                }
                if group?.string(forKey: WidgetWorkAPI.tokenKey) == token {
                    group?.removeObject(forKey: WidgetWorkAPI.tokenKey)
                }
                if let usableCode,
                   let renewed = await redeemAndStore(code: usableCode, group: group, own: own) {
                    let retry = await fetch(token: renewed, group: group, own: own)
                    if case .fresh(let payload) = retry {
                        return WorkEntry(date: now, payload: payload, updatedAt: now, stale: false)
                    }
                }
            case .failed:
                if notice == nil { notice = "拉数据失败：网络不通，稍后自动重试" }
            }
        }

        // 拉不到：有缓存用缓存（标更新时间），没有就显示同步引导
        if let cache = bestCache(group: group, own: own),
           let payload = decode(cache.data) {
            return WorkEntry(date: now, payload: payload, updatedAt: cache.at, stale: true)
        }
        return WorkEntry(date: now, payload: nil, updatedAt: nil, stale: true,
                         notice: notice)
    }

    /// 只读缓存的 entry（placeholder / snapshot 用，不联网）
    static func cachedEntry() -> WorkEntry {
        let now = Date()
        if let cache = bestCache(group: WidgetWorkAPI.groupDefaults, own: .standard),
           let payload = decode(cache.data) {
            return WorkEntry(date: now, payload: payload, updatedAt: cache.at,
                             stale: now.timeIntervalSince(cache.at) > 15 * 60)
        }
        return WorkEntry(date: now, payload: nil, updatedAt: nil, stale: true)
    }

    private enum FetchResult {
        case fresh(WorkPayload)
        case unauthorized
        case failed
    }

    private static func fetch(token: String, group: UserDefaults?,
                              own: UserDefaults) async -> FetchResult {
        guard let resp = await WidgetWorkAPI.fetchWork(token: token) else { return .failed }
        if resp.status == 401 || resp.status == 403 { return .unauthorized }
        guard resp.status == 200, WidgetWorkAPI.isValidWorkData(resp.data),
              let payload = decode(resp.data) else { return .failed }
        // group + 自己 defaults 双写：App 和另外两个小组件都能直接读到
        if let group { WidgetWorkAPI.storeCache(resp.data, in: group) }
        WidgetWorkAPI.storeCache(resp.data, in: own)
        return .fresh(payload)
    }

    private static func redeemAndStore(code: String, group: UserDefaults?,
                                       own: UserDefaults) async -> String? {
        guard let token = await WidgetWorkAPI.redeem(code: code, deviceName: "小组件")
        else { return nil }
        own.set(token, forKey: WidgetWorkAPI.tokenKey)
        own.set(code, forKey: pairCodeUsedKey)
        // 顺手写进 group：三个小组件共用，一处填码全部通；App 也能读到
        group?.set(token, forKey: WidgetWorkAPI.tokenKey)
        return token
    }

    private static func bestCache(group: UserDefaults?, own: UserDefaults)
        -> (data: Data, at: Date)? {
        let candidates = [group.flatMap { WidgetWorkAPI.readCache(from: $0) },
                          WidgetWorkAPI.readCache(from: own)].compactMap { $0 }
        return candidates.max(by: { $0.at < $1.at })
    }

    private static func decode(_ data: Data) -> WorkPayload? {
        try? JSONDecoder().decode(WorkPayload.self, from: data)
    }

    private static func nonEmpty(_ value: String?) -> String? {
        guard let value, !value.isEmpty else { return nil }
        return value
    }
}

// MARK: - 三个小组件

struct ScheduleWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "com.example.stocks.work.schedule",
                               provider: WorkProvider()) { entry in
            ScheduleWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 安排")
        .description("今日待办与下一项，右上角 AI 快速创建。")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct FocusWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "com.example.stocks.work.focus",
                               provider: WorkProvider()) { entry in
            FocusWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 专注")
        .description("当前专注步骤与倒计时，右上角 AI 快速创建。")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

struct ShiftWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "com.example.stocks.work.shift",
                               provider: WorkProvider()) { entry in
            ShiftWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 班表")
        .description("今日班次与下一班，右上角 AI 快速创建。")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

// MARK: - 通用视图件

private let workAccent = Color(red: 0, green: 113.0 / 255.0, blue: 227.0 / 255.0) // #0071e3

private func workBackground(_ colorScheme: ColorScheme) -> Color {
    // 中性底：浅色纯白、深色近黑，文字走 primary/secondary 自动适配
    colorScheme == .dark ? Color(red: 0.05, green: 0.05, blue: 0.06) : .white
}

/// 右上角 AI 快捷按钮：点开 App 直达 AI 助手创建输入。
/// Link 在小组件里优先于整块的 widgetURL，主体点击仍进对应 tab。
private struct AIButton: View {
    var body: some View {
        Link(destination: URL(string: "stockslive://ai")!) {
            HStack(spacing: 3) {
                Image(systemName: "sparkles")
                    .font(.system(size: 10, weight: .semibold))
                Text("AI")
                    .font(.caption.weight(.semibold))
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .background(workAccent, in: Capsule())
        }
    }
}

/// 小组件顶栏：图标 + 标题，右边 AI 按钮
private struct WorkHeader: View {
    let title: String
    let icon: String

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: icon)
                .font(.caption)
                .foregroundStyle(.secondary)
                .widgetAccentable()
            Text(title)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
            AIButton()
        }
    }
}

/// 无 token 无缓存时的同步引导（带 AI 按钮，不是死占位）
private struct WorkNoDataView: View {
    @Environment(\.widgetFamily) private var family
    let title: String
    let icon: String
    var notice: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: title, icon: icon)
            Spacer(minLength: 0)
            Text("打开日刊自动同步")
                .font(.headline)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Text(notice ?? (family == .systemMedium
                 ? "打开一次 App 登录后自动配对；或长按小组件 → 编辑，填配对码"
                 : "打开一次 App，登录后自动配对"))
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

/// 用缓存时标的更新时间；数据新鲜时不占地方
private struct StaleNote: View {
    let entry: WorkEntry

    var body: some View {
        if entry.stale, let updatedAt = entry.updatedAt {
            Text("更新 \(WorkTime.clock(updatedAt))")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .monospacedDigit()
                .lineLimit(1)
        }
    }
}

// MARK: - 安排

struct ScheduleWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: WorkEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { workBackground(colorScheme) }
            .widgetURL(URL(string: "stockslive://work?tab=sch"))
            .unredacted()
    }

    @ViewBuilder
    private var content: some View {
        if let schedule = entry.payload?.schedule {
            if family == .systemMedium {
                medium(schedule)
            } else {
                small(schedule)
            }
        } else if entry.payload != nil {
            emptySchedule
        } else {
            WorkNoDataView(title: "安排", icon: "checklist", notice: entry.notice)
        }
    }

    private func small(_ s: WorkPayload.Schedule) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "安排", icon: "checklist")
            Spacer(minLength: 0)
            if let next = s.next, let title = next.title, !title.isEmpty {
                if let at = WorkTime.parse(next.at) {
                    HStack(spacing: 4) {
                        Text(WorkTime.dayClock(at, now: entry.date))
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(workAccent)
                            .monospacedDigit()
                        Text(WorkTime.relative(at, now: entry.date))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                }
                Text(title)
                    .font(.headline)
                    .lineLimit(2)
            } else if (s.pending_today ?? 0) > 0 {
                Text("今日还有 \(s.pending_today ?? 0) 项")
                    .font(.headline)
                    .lineLimit(2)
            } else if (s.done_today ?? 0) > 0 {
                Text("今日全部完成")
                    .font(.headline)
                Text("已完成 \(s.done_today ?? 0) 项")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                Text("今日暂无安排")
                    .font(.headline)
                Text("点右上角 AI 排一个")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            HStack(spacing: 4) {
                Text(footerText(s))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                StaleNote(entry: entry)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func medium(_ s: WorkPayload.Schedule) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            WorkHeader(title: "安排", icon: "checklist")
            HStack(alignment: .top, spacing: 14) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(s.pending_today ?? 0)")
                        .font(.system(size: 34, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .lineLimit(1)
                    Text("今日待办")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Text(footerText(s, includePending: false))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
                .frame(width: 92, alignment: .leading)

                Divider()

                VStack(alignment: .leading, spacing: 7) {
                    let items = Array((s.items ?? []).prefix(3))
                    if items.isEmpty {
                        Text((s.done_today ?? 0) > 0 && (s.pending_today ?? 0) == 0
                             ? "今日全部完成" : "今日暂无安排")
                            .font(.subheadline.weight(.medium))
                        Text("点右上角 AI 快速创建")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(items.indices, id: \.self) { index in
                            itemRow(items[index])
                        }
                    }
                    Spacer(minLength: 0)
                    HStack(spacing: 0) {
                        Spacer(minLength: 0)
                        StaleNote(entry: entry)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func itemRow(_ item: WorkPayload.Schedule.Item) -> some View {
        let done = item.done ?? false
        return HStack(alignment: .firstTextBaseline, spacing: 7) {
            Image(systemName: done ? "checkmark.circle.fill" : "circle")
                .font(.caption)
                .foregroundStyle(done ? Color.secondary : workAccent)
            if let at = WorkTime.parse(item.at) {
                Text(WorkTime.clock(at))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(done ? Color.secondary : workAccent)
                    .monospacedDigit()
            }
            Text(item.title ?? "")
                .font(.subheadline)
                .foregroundStyle(done ? Color.secondary : Color.primary)
                .strikethrough(done, color: .secondary)
                .lineLimit(1)
            Spacer(minLength: 0)
        }
    }

    private var emptySchedule: some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "安排", icon: "checklist")
            Spacer(minLength: 0)
            Text("今日暂无安排")
                .font(.headline)
            Text("点右上角 AI 排一个")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func footerText(_ s: WorkPayload.Schedule,
                            includePending: Bool = true) -> String {
        var parts: [String] = []
        if includePending { parts.append("待办 \(s.pending_today ?? 0)") }
        parts.append("完成 \(s.done_today ?? 0)")
        if let overdue = s.overdue, overdue > 0 {
            parts.append("逾期 \(overdue)")
        }
        return parts.joined(separator: " · ")
    }
}

// MARK: - 专注

struct FocusWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: WorkEntry

    var body: some View {
        content
            .containerBackground(for: .widget) {
                family == .accessoryRectangular
                    ? Color.clear : workBackground(colorScheme)
            }
            .widgetURL(URL(string: "stockslive://work?tab=focus"))
            .unredacted()
    }

    @ViewBuilder
    private var content: some View {
        if family == .accessoryRectangular {
            rectangular
        } else if let focus = entry.payload?.focus {
            if family == .systemMedium {
                medium(focus)
            } else {
                small(focus)
            }
        } else if entry.payload != nil {
            emptyFocus
        } else {
            WorkNoDataView(title: "专注", icon: "timer", notice: entry.notice)
        }
    }

    // 状态文案：running 看 mode（专注/休息），planned/upcoming 是待开始
    private func stateLabel(_ f: WorkPayload.Focus) -> String {
        switch f.state {
        case "running":
            return WorkTime.modeLabel(f.mode) ?? "专注中"
        case "upcoming":
            return "即将开始"
        case "planned":
            return "已安排"
        default:
            return "专注"
        }
    }

    private func stepTitle(_ f: WorkPayload.Focus) -> String {
        if let step = f.step, !step.isEmpty { return step }
        return f.state == "running" ? "专注中" : "专注安排"
    }

    private func stepCountText(_ f: WorkPayload.Focus) -> String? {
        guard let total = f.total_steps, total > 0 else { return nil }
        let current = min(max((f.step_idx ?? 0) + 1, 1), total)
        return "第 \(current)/\(total) 步"
    }

    private var isRunning: Bool { entry.payload?.focus?.state == "running" }
    private var isPlanned: Bool {
        let state = entry.payload?.focus?.state
        return state == "planned" || state == "upcoming"
    }

    private func small(_ f: WorkPayload.Focus) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "专注", icon: "timer")
            Spacer(minLength: 0)
            if isRunning || isPlanned {
                Text(stateLabel(f))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(workAccent)
                Text(stepTitle(f))
                    .font(.headline)
                    .lineLimit(2)
                bigTime(f, size: 30)
            } else {
                Text("暂无专注安排")
                    .font(.headline)
                Text("点右上角 AI 排一个")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            HStack(spacing: 4) {
                Text(footerText(f))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                StaleNote(entry: entry)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func medium(_ f: WorkPayload.Focus) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "专注", icon: "timer")
            if isRunning || isPlanned {
                HStack(alignment: .center, spacing: 14) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(stateLabel(f))
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(workAccent)
                        Text(stepTitle(f))
                            .font(.title3.weight(.semibold))
                            .lineLimit(2)
                        if let next = f.next_step, !next.isEmpty {
                            Text("下一步：\(next)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    bigTime(f, size: 34)
                }
                Spacer(minLength: 0)
                if let total = f.total_steps, total > 0 {
                    progressBar(current: min(max((f.step_idx ?? 0) + 1, 1), total),
                                total: total)
                }
            } else {
                Spacer(minLength: 0)
                Text("暂无专注安排")
                    .font(.headline)
                Text("点右上角 AI 排一个专注计划")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
            HStack(spacing: 4) {
                Text(footerText(f))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Spacer(minLength: 0)
                StaleNote(entry: entry)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    /// 大字时间：进行中走系统逐秒倒计时；待开始给开始时刻；已过点给状态词
    @ViewBuilder
    private func bigTime(_ f: WorkPayload.Focus, size: CGFloat) -> some View {
        if isRunning, let ends = WorkTime.parse(f.ends_at) {
            if ends > entry.date {
                Text(timerInterval: entry.date...ends, countsDown: true)
                    .font(.system(size: size, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.55)
            } else {
                Text("已完成")
                    .font(.system(size: size, weight: .semibold, design: .rounded))
                    .lineLimit(1)
                    .minimumScaleFactor(0.55)
            }
        } else if isPlanned, let starts = WorkTime.parse(f.starts_at) {
            VStack(alignment: .trailing, spacing: 1) {
                Text(WorkTime.clock(starts))
                    .font(.system(size: size, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.55)
                Text(starts > entry.date
                     ? "\(WorkTime.relative(starts, now: entry.date))开始"
                     : "该开始了")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
    }

    private func progressBar(current: Int, total: Int) -> some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.10))
                Capsule().fill(workAccent)
                    .frame(width: max(6, geo.size.width * CGFloat(current) / CGFloat(total)))
            }
        }
        .frame(height: 5)
    }

    private func footerText(_ f: WorkPayload.Focus) -> String {
        var parts: [String] = []
        if let steps = stepCountText(f) { parts.append(steps) }
        if isRunning, let ends = WorkTime.parse(f.ends_at) {
            parts.append(ends > entry.date ? "到 \(WorkTime.clock(ends))" : "打开日刊继续")
        } else if isPlanned, let starts = WorkTime.parse(f.starts_at) {
            parts.append("\(WorkTime.dayClock(starts, now: entry.date)) 开始")
        }
        return parts.joined(separator: " · ")
    }

    private var emptyFocus: some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "专注", icon: "timer")
            Spacer(minLength: 0)
            Text("暂无专注安排")
                .font(.headline)
            Text("点右上角 AI 排一个")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    // 锁屏矩形：整块点击进专注 tab（锁屏不支持块内独立按钮，不放 AI）
    @ViewBuilder
    private var rectangular: some View {
        if let f = entry.payload?.focus, isRunning || isPlanned {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Image(systemName: "timer")
                        .font(.caption)
                        .widgetAccentable()
                    Text(stepTitle(f))
                        .font(.headline)
                        .lineLimit(1)
                }
                HStack(spacing: 4) {
                    if isRunning, let ends = WorkTime.parse(f.ends_at), ends > entry.date {
                        Text(timerInterval: entry.date...ends, countsDown: true)
                            .monospacedDigit()
                    } else if isPlanned, let starts = WorkTime.parse(f.starts_at) {
                        Text("\(WorkTime.clock(starts)) 开始")
                            .monospacedDigit()
                    } else {
                        Text(stateLabel(f))
                    }
                    if let steps = stepCountText(f) {
                        Text("· \(steps)")
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else if entry.payload != nil {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Image(systemName: "timer")
                        .font(.caption)
                        .widgetAccentable()
                    Text("暂无专注安排")
                        .font(.headline)
                        .lineLimit(1)
                }
                Text("打开日刊排一个")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Image(systemName: "timer")
                        .font(.caption)
                        .widgetAccentable()
                    Text("打开日刊自动同步")
                        .font(.headline)
                        .lineLimit(1)
                }
                Text("专注步骤与倒计时")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - 班表

struct ShiftWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: WorkEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { workBackground(colorScheme) }
            .widgetURL(URL(string: "stockslive://work?tab=shift"))
            .unredacted()
    }

    @ViewBuilder
    private var content: some View {
        if let shift = entry.payload?.shift {
            if family == .systemMedium {
                medium(shift)
            } else {
                small(shift)
            }
        } else if entry.payload != nil {
            emptyShift
        } else {
            WorkNoDataView(title: "班表", icon: "briefcase", notice: entry.notice)
        }
    }

    /// 今日主信息：上班中（active）优先，其次今日班次 / 休息 / 无班
    private func headline(_ s: WorkPayload.Shift)
        -> (badge: String?, big: String, sub: String?) {
        if let active = s.active {
            let name = displayName(name: active.name, short: active.short) ?? "上班中"
            var sub = WorkTime.rangeText(start: active.start, end: active.end)
            if let end = WorkTime.clockText(active.end) {
                sub = "\(end) 下班"
            }
            if active.continued == true {
                sub = [sub, "跨夜延续"].compactMap { $0 }.joined(separator: " · ")
            }
            return ("上班中", name, sub)
        }
        if let today = s.today {
            if today.rest == true {
                return (nil, "休息", "今天不上班")
            }
            let name = displayName(name: today.name, short: today.short) ?? "今日班次"
            let range = WorkTime.rangeText(start: today.start, end: today.end)
            let kind = WorkTime.kindLabel(today.kind)
            let sub = [range, kind].compactMap { $0 }.joined(separator: " · ")
            return ("今日班次", name, sub.isEmpty ? nil : sub)
        }
        return (nil, "今日无班次", nil)
    }

    private func nextText(_ s: WorkPayload.Shift) -> String? {
        guard let next = s.next else { return nil }
        let name = displayName(name: next.name, short: next.short)
        let day = WorkTime.dayLabel(next.day, now: entry.date)
        let start = WorkTime.clockText(next.start)
        let parts = [day, name, start].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    private func small(_ s: WorkPayload.Shift) -> some View {
        let head = headline(s)
        return VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "班表", icon: "briefcase")
            Spacer(minLength: 0)
            if let badge = head.badge {
                HStack(spacing: 4) {
                    if s.active != nil {
                        Circle().fill(workAccent).frame(width: 6, height: 6)
                    }
                    Text(badge)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(s.active != nil ? workAccent : Color.secondary)
                }
            }
            Text(head.big)
                .font(.system(size: 28, weight: .semibold, design: .rounded))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            if let sub = head.sub {
                Text(sub)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            Spacer(minLength: 0)
            HStack(spacing: 4) {
                if let next = nextText(s) {
                    Text("下一班 \(next)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                }
                Spacer(minLength: 0)
                StaleNote(entry: entry)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func medium(_ s: WorkPayload.Shift) -> some View {
        let head = headline(s)
        return VStack(alignment: .leading, spacing: 8) {
            WorkHeader(title: "班表", icon: "briefcase")
            HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                if let badge = head.badge {
                    HStack(spacing: 4) {
                        if s.active != nil {
                            Circle().fill(workAccent).frame(width: 6, height: 6)
                        }
                        Text(badge)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(s.active != nil ? workAccent : Color.secondary)
                    }
                }
                Text(head.big)
                    .font(.system(size: 32, weight: .semibold, design: .rounded))
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                if let sub = head.sub {
                    Text(sub)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
            }
            .frame(width: 150, alignment: .leading)

            Divider()

            VStack(alignment: .leading, spacing: 4) {
                Text("下一班")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if let next = s.next {
                    Text([WorkTime.dayLabel(next.day, now: entry.date),
                          displayName(name: next.name, short: next.short)]
                        .compactMap { $0 }.joined(separator: " "))
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(2)
                    if let start = WorkTime.clockText(next.start) {
                        Text("\(start) 上班")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                } else {
                    Text("暂无排班")
                        .font(.subheadline.weight(.medium))
                    Text("点右上角 AI 问班表")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                HStack(spacing: 0) {
                    Spacer(minLength: 0)
                    StaleNote(entry: entry)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private var emptyShift: some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "班表", icon: "briefcase")
            Spacer(minLength: 0)
            Text("暂无班表数据")
                .font(.headline)
            Text("打开日刊同步一次")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func displayName(name: String?, short: String?) -> String? {
        if let name, !name.isEmpty { return name }
        if let short, !short.isEmpty { return short }
        return nil
    }
}

// MARK: - 时间格式化（Asia/Shanghai 墙钟，与服务端契约一致）

enum WorkTime {
    static let timeZone = TimeZone(identifier: "Asia/Shanghai") ?? .current

    private static var calendar: Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        return cal
    }

    private static func formatter(_ format: String) -> DateFormatter {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = timeZone
        f.dateFormat = format
        return f
    }

    /// 解析 "YYYY-MM-DD HH:MM:SS" 墙钟字符串（容忍 T 分隔 / 缺秒）
    static func parse(_ text: String?) -> Date? {
        guard let text else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        for format in ["yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm",
                       "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm"] {
            if let date = formatter(format).date(from: trimmed) { return date }
        }
        return nil
    }

    static func clock(_ date: Date) -> String {
        formatter("HH:mm").string(from: date)
    }

    /// 今天 / 明天 / M月d日 + 时刻
    static func dayClock(_ date: Date, now: Date) -> String {
        let cal = calendar
        if cal.isDate(date, inSameDayAs: now) { return "今天 \(clock(date))" }
        if let tomorrow = cal.date(byAdding: .day, value: 1, to: now),
           cal.isDate(date, inSameDayAs: tomorrow) {
            return "明天 \(clock(date))"
        }
        return formatter("M月d日 HH:mm").string(from: date)
    }

    /// 还有多久 / 已过多久（分钟级，小组件不用秒）
    static func relative(_ date: Date, now: Date) -> String {
        let minutes = Int((date.timeIntervalSince(now) / 60).rounded())
        if minutes == 0 { return "就是现在" }
        let absMinutes = abs(minutes)
        let text: String
        if absMinutes >= 24 * 60 {
            text = "\(absMinutes / (24 * 60)) 天"
        } else if absMinutes >= 60 {
            let rest = absMinutes % 60
            text = rest == 0 ? "\(absMinutes / 60) 小时"
                             : "\(absMinutes / 60) 小时 \(rest) 分"
        } else {
            text = "\(absMinutes) 分钟"
        }
        return minutes > 0 ? "还有 \(text)" : "已过 \(text)"
    }

    /// 班次起止可能是完整时间字符串，也可能只是 "HH:MM"，统一取 HH:mm
    static func clockText(_ text: String?) -> String? {
        guard let text else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        if let date = parse(trimmed) { return clock(date) }
        let parts = trimmed.split(separator: ":")
        if parts.count >= 2,
           let hour = Int(parts[0]), let minute = Int(parts[1].prefix(2)),
           (0...23).contains(hour), (0...59).contains(minute) {
            return String(format: "%02d:%02d", hour, minute)
        }
        return nil
    }

    static func rangeText(start: String?, end: String?) -> String? {
        let startText = clockText(start)
        let endText = clockText(end)
        switch (startText, endText) {
        case let (start?, end?): return "\(start)–\(end)"
        case let (start?, nil): return "\(start) 上班"
        case let (nil, end?): return "到 \(end)"
        case (nil, nil): return nil
        }
    }

    /// 下一班的 day 可能是 "YYYY-MM-DD"，也可能已是中文标签；日期转今天/明天/周X
    static func dayLabel(_ text: String?, now: Date) -> String? {
        guard let text else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        if let date = formatter("yyyy-MM-dd").date(from: trimmed) {
            let cal = calendar
            if cal.isDate(date, inSameDayAs: now) { return "今天" }
            if let tomorrow = cal.date(byAdding: .day, value: 1, to: now),
               cal.isDate(date, inSameDayAs: tomorrow) {
                return "明天"
            }
            let weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
            let weekday = cal.component(.weekday, from: date)
            let monthDay = formatter("M月d日").string(from: date)
            return "\(weekdays[max(0, min(6, weekday - 1))]) \(monthDay)"
        }
        return trimmed
    }

    /// 专注 mode：中文原样显示，英文映射，认不出的不显示
    static func modeLabel(_ mode: String?) -> String? {
        guard let mode else { return nil }
        let trimmed = mode.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.unicodeScalars.contains(where: { $0.value >= 0x4E00 && $0.value <= 0x9FFF }) {
            return trimmed
        }
        switch trimmed.lowercased() {
        case "focus", "focusing", "work": return "专注中"
        case "break", "rest", "relax": return "休息中"
        default: return nil
        }
    }

    /// 班次 kind：中文原样显示，英文映射，认不出的不显示
    static func kindLabel(_ kind: String?) -> String? {
        guard let kind else { return nil }
        let trimmed = kind.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.unicodeScalars.contains(where: { $0.value >= 0x4E00 && $0.value <= 0x9FFF }) {
            return trimmed
        }
        switch trimmed.lowercased() {
        case "day": return "日班"
        case "night": return "夜班"
        case "evening", "swing": return "晚班"
        case "rest", "off": return "休息"
        default: return nil
        }
    }
}
