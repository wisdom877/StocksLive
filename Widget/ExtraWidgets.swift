import WidgetKit
import SwiftUI

// MARK: - 创意小组件（今日一屏 / 专注锁屏 / 下一件事 / 行情速览 / AI 快捷 / 本周班表）
//
// 数据复用 /widget/work（WorkProvider）与 /widget/market，token 走共享钥匙串，
// 免配对。配色中性黑白灰，蓝 #0071e3 只给交互与强调；涨跌红绿为行情语义色。

// MARK: 今日一屏（中号：安排 + 专注 + 班表）

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "top.wisdomhqq.stocks.today",
                               provider: WorkProvider()) { entry in
            TodayWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 今日一屏")
        .description("安排、专注、班表一屏看全，点区域进对应页。")
        .supportedFamilies([.systemMedium])
    }
}

struct TodayWidgetView: View {
    @Environment(\.colorScheme) private var colorScheme
    let entry: WorkEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { workBackground(colorScheme) }
            .unredacted()
    }

    @ViewBuilder
    private var content: some View {
        if let p = entry.payload {
            VStack(alignment: .leading, spacing: 8) {
                WorkHeader(title: "今日一屏", icon: "rectangle.grid.1x2")
                HStack(alignment: .top, spacing: 12) {
                    cell(icon: "checklist", title: "安排",
                         big: "\(p.schedule?.pending_today ?? 0) 项待办",
                         sub: p.schedule?.next?.title ?? "暂无下一项",
                         url: "stockslive://work?tab=sch")
                    Divider()
                    cell(icon: "timer", title: "专注",
                         big: focusBig(p.focus),
                         sub: p.focus?.step ?? "暂无安排",
                         url: "stockslive://work?tab=focus")
                    Divider()
                    cell(icon: "briefcase", title: "班表",
                         big: shiftBig(p.shift),
                         sub: shiftSub(p.shift),
                         url: "stockslive://work?tab=shift")
                }
                Spacer(minLength: 0)
                HStack(spacing: 0) {
                    Spacer(minLength: 0)
                    StaleNote(entry: entry)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            WorkNoDataView(title: "今日一屏", icon: "rectangle.grid.1x2",
                           notice: entry.notice)
        }
    }

    private func cell(icon: String, title: String, big: String, sub: String,
                      url: String) -> some View {
        Link(destination: URL(string: url)!) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 3) {
                    Image(systemName: icon).font(.caption2)
                    Text(title).font(.caption2)
                }
                .foregroundStyle(.secondary)
                Text(big)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.primary)
                    .lineLimit(1).minimumScaleFactor(0.75)
                Text(sub)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func focusBig(_ f: WorkPayload.Focus?) -> String {
        switch f?.state {
        case "running":
            if let ends = WorkTime.parse(f?.ends_at), ends > entry.date {
                return "到 \(WorkTime.clock(ends))"
            }
            return "专注中"
        case "planned", "upcoming":
            if let starts = WorkTime.parse(f?.starts_at) {
                return "\(WorkTime.clock(starts)) 开始"
            }
            return "已安排"
        default:
            return "暂无"
        }
    }

    private func shiftBig(_ s: WorkPayload.Shift?) -> String {
        if let a = s?.active { return a.name ?? a.short ?? "上班中" }
        if let t = s?.today {
            if t.rest == true { return "休息" }
            return t.name ?? t.short ?? "今日班次"
        }
        return "今日无班"
    }

    private func shiftSub(_ s: WorkPayload.Shift?) -> String {
        if let a = s?.active, let end = WorkTime.clockText(a.end) {
            return "\(end) 下班"
        }
        if let t = s?.today, t.rest != true,
           let range = WorkTime.rangeText(start: t.start, end: t.end) {
            return range
        }
        if let n = s?.next {
            return "下一班 \(WorkTime.dayLabel(n.day, now: entry.date) ?? "") \(n.name ?? n.short ?? "")"
        }
        return "暂无排班"
    }
}

// MARK: 专注倒计时锁屏（矩形 + 圆形）

struct FocusLockWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "top.wisdomhqq.stocks.focus.lock",
                               provider: WorkProvider()) { entry in
            FocusLockWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 专注倒计时")
        .description("锁屏看当前专注步骤与剩余时间。")
        .supportedFamilies([.accessoryRectangular, .accessoryCircular])
    }
}

struct FocusLockWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WorkEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { Color.clear }
            .widgetURL(URL(string: "stockslive://work?tab=focus"))
            .unredacted()
    }

    private var focus: WorkPayload.Focus? { entry.payload?.focus }
    private var running: Bool { focus?.state == "running" }
    private var planned: Bool {
        focus?.state == "planned" || focus?.state == "upcoming"
    }

    @ViewBuilder
    private var content: some View {
        if family == .accessoryCircular {
            circular
        } else {
            rectangular
        }
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Image(systemName: "timer").font(.caption)
                if running, let ends = WorkTime.parse(focus?.ends_at),
                   ends > entry.date {
                    Text(timerInterval: entry.date...ends, countsDown: true)
                        .font(.caption2.weight(.semibold))
                        .monospacedDigit().lineLimit(1)
                        .minimumScaleFactor(0.6)
                } else {
                    Text(planned ? "待开始" : "专注")
                        .font(.caption2.weight(.semibold))
                }
            }
        }
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                Image(systemName: "timer").font(.caption).widgetAccentable()
                Text(focus?.step ?? (entry.payload == nil ? "打开日刊自动同步" : "暂无专注安排"))
                    .font(.headline).lineLimit(1)
            }
            HStack(spacing: 4) {
                if running, let ends = WorkTime.parse(focus?.ends_at),
                   ends > entry.date {
                    Text("剩余").foregroundStyle(.secondary)
                    Text(timerInterval: entry.date...ends, countsDown: true)
                        .monospacedDigit()
                } else if planned, let starts = WorkTime.parse(focus?.starts_at) {
                    Text("\(WorkTime.clock(starts)) 开始").monospacedDigit()
                } else {
                    Text(entry.payload == nil ? "专注倒计时" : "打开日刊排一个")
                        .foregroundStyle(.secondary)
                }
                if let total = focus?.total_steps, total > 0 {
                    Text("· 第 \(min(max((focus?.step_idx ?? 0) + 1, 1), total))/\(total) 步")
                        .foregroundStyle(.secondary)
                }
            }
            .font(.caption).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: 下一件事（小号极简）

struct NextWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "top.wisdomhqq.stocks.next",
                               provider: WorkProvider()) { entry in
            NextWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 下一件事")
        .description("最近一个提醒与倒计时，极简小号。")
        .supportedFamilies([.systemSmall])
    }
}

struct NextWidgetView: View {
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
        if let next = entry.payload?.schedule?.next,
           let title = next.title, !title.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                WorkHeader(title: "下一件事", icon: "bell")
                Spacer(minLength: 0)
                if let at = WorkTime.parse(next.at) {
                    Text(WorkTime.relative(at, now: entry.date))
                        .font(.system(size: 26, weight: .semibold, design: .rounded))
                        .foregroundStyle(workAccent)
                        .lineLimit(1).minimumScaleFactor(0.6)
                    Text(WorkTime.dayClock(at, now: entry.date))
                        .font(.caption).foregroundStyle(.secondary)
                        .monospacedDigit()
                }
                Text(title).font(.headline).lineLimit(2)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else if entry.payload != nil {
            VStack(alignment: .leading, spacing: 6) {
                WorkHeader(title: "下一件事", icon: "bell")
                Spacer(minLength: 0)
                Text("暂无提醒").font(.headline)
                Text("点右上角 AI 排一个")
                    .font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            WorkNoDataView(title: "下一件事", icon: "bell", notice: entry.notice)
        }
    }
}

// MARK: AI 快捷（小号，无需数据）

struct AIWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "top.wisdomhqq.stocks.ai",
                               provider: AIProvider()) { _ in
            AIWidgetView()
        }
        .configurationDisplayName("日刊 · AI 快捷")
        .description("点开直达 AI 助手，一句话创建安排。")
        .supportedFamilies([.systemSmall, .accessoryCircular])
    }
}

struct AIEntry: TimelineEntry { let date: Date }

struct AIProvider: TimelineProvider {
    func placeholder(in context: Context) -> AIEntry { AIEntry(date: Date()) }
    func getSnapshot(in context: Context,
                     completion: @escaping (AIEntry) -> Void) {
        completion(AIEntry(date: Date()))
    }
    func getTimeline(in context: Context,
                     completion: @escaping (Timeline<AIEntry>) -> Void) {
        completion(Timeline(entries: [AIEntry(date: Date())], policy: .never))
    }
}

struct AIWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        content
            .containerBackground(for: .widget) {
                family == .accessoryCircular
                    ? Color.clear : workBackground(colorScheme)
            }
            .widgetURL(URL(string: "stockslive://ai"))
            .unredacted()
    }

    @ViewBuilder
    private var content: some View {
        if family == .accessoryCircular {
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: "sparkles").font(.title3)
            }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 4) {
                    Image(systemName: "sparkles")
                        .font(.caption).foregroundStyle(.secondary)
                    Text("AI 助手").font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Text("一句话\n创建安排")
                    .font(.title3.weight(.semibold))
                Text("点开直接说")
                    .font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                Text("开始")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14).padding(.vertical, 6)
                    .background(workAccent, in: Capsule())
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }
}

// MARK: 本周班表（中号一周条）

struct WeekShiftWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "top.wisdomhqq.stocks.shift.week",
                               provider: WorkProvider()) { entry in
            WeekShiftWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 本周班表")
        .description("一周班次一览，今天高亮。")
        .supportedFamilies([.systemMedium])
    }
}

struct WeekShiftWidgetView: View {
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
        if let week = entry.payload?.shift?.week, !week.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                WorkHeader(title: "本周班表", icon: "calendar")
                HStack(spacing: 6) {
                    ForEach(week.indices, id: \.self) { i in
                        dayCell(week[i], index: i)
                    }
                }
                Spacer(minLength: 0)
                HStack(spacing: 4) {
                    Text(todayLine(week))
                        .font(.caption).foregroundStyle(.secondary)
                        .lineLimit(1).minimumScaleFactor(0.8)
                    Spacer(minLength: 0)
                    StaleNote(entry: entry)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else if entry.payload != nil {
            VStack(alignment: .leading, spacing: 6) {
                WorkHeader(title: "本周班表", icon: "calendar")
                Spacer(minLength: 0)
                Text("暂无班表数据").font(.headline)
                Text("打开日刊同步一次")
                    .font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            WorkNoDataView(title: "本周班表", icon: "calendar",
                           notice: entry.notice)
        }
    }

    private func dayCell(_ d: WorkPayload.Shift.WeekDay, index: Int) -> some View {
        let labels = ["一", "二", "三", "四", "五", "六", "日"]
        let isToday = d.is_today == true
        let label = (d.short?.isEmpty == false ? d.short! :
                     (d.rest == true ? "休" : "—"))
        return VStack(spacing: 3) {
            Text(labels[min(index, 6)])
                .font(.caption2)
                .foregroundStyle(isToday ? workAccent : Color.secondary)
            Text(label)
                .font(.subheadline.weight(isToday ? .bold : .medium))
                .foregroundStyle(isToday ? workAccent :
                                 (d.rest == true ? Color.secondary : Color.primary))
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 7)
        .background(isToday ? workAccent.opacity(0.12)
                            : Color.primary.opacity(0.05),
                    in: RoundedRectangle(cornerRadius: 10))
        .overlay {
            if isToday {
                RoundedRectangle(cornerRadius: 10)
                    .stroke(workAccent, lineWidth: 1)
            }
        }
    }

    private func todayLine(_ week: [WorkPayload.Shift.WeekDay]) -> String {
        guard let t = week.first(where: { $0.is_today == true }) else {
            return ""
        }
        if t.rest == true { return "今天休息" }
        let name = t.name ?? t.short ?? "今日班次"
        if let range = WorkTime.rangeText(start: t.start, end: t.end) {
            return "今天 \(name) \(range)"
        }
        return "今天 \(name)"
    }
}

// MARK: 行情速览（中号：指数 + 自选）

struct MarketPayload: Codable {
    var ok: Bool?
    var market_state: String?
    var indices: [Row]?
    var rows: [Row]?

    struct Row: Codable {
        var code: String?
        var name: String?
        var price: Double?
        var pct: Double?
        var bucket: String?
    }
}

struct MarketEntry: TimelineEntry {
    let date: Date
    let payload: MarketPayload?
    let updatedAt: Date?
    let stale: Bool
    var notice: String? = nil
}

struct MarketProvider: TimelineProvider {
    func placeholder(in context: Context) -> MarketEntry {
        MarketLoader.cachedEntry()
    }
    func getSnapshot(in context: Context,
                     completion: @escaping (MarketEntry) -> Void) {
        completion(MarketLoader.cachedEntry())
    }
    func getTimeline(in context: Context,
                     completion: @escaping (Timeline<MarketEntry>) -> Void) {
        Task {
            let entry = await MarketLoader.load()
            // 交易时段 15 分钟一刷（系统预算内），无数据 5 分钟重试
            let reload = entry.date.addingTimeInterval(
                entry.payload == nil ? 5 * 60 : 15 * 60)
            completion(Timeline(entries: [entry], policy: .after(reload)))
        }
    }
}

enum MarketLoader {
    private static let cacheKey = "widget.marketCache"
    private static let cacheAtKey = "widget.marketCacheAt"

    static func load() async -> MarketEntry {
        let now = Date()
        if let token = WidgetWorkAPI.sharedToken(),
           let resp = await WidgetWorkAPI.fetchMarket(token: token) {
            if resp.status == 401 || resp.status == 403 {
                WidgetWorkAPI.clearSharedToken()
            } else if resp.status == 200,
                      WidgetWorkAPI.isValidWorkData(resp.data),
                      let payload = decode(resp.data) {
                UserDefaults.standard.set(resp.data, forKey: cacheKey)
                UserDefaults.standard.set(now.timeIntervalSince1970,
                                          forKey: cacheAtKey)
                return MarketEntry(date: now, payload: payload,
                                   updatedAt: now, stale: false)
            }
        }
        return cachedEntry(stale: true)
    }

    static func cachedEntry(stale: Bool = false) -> MarketEntry {
        let now = Date()
        if let data = UserDefaults.standard.data(forKey: cacheKey),
           let payload = decode(data) {
            let at = Date(timeIntervalSince1970:
                          UserDefaults.standard.double(forKey: cacheAtKey))
            return MarketEntry(date: now, payload: payload, updatedAt: at,
                               stale: stale || now.timeIntervalSince(at) > 15 * 60)
        }
        return MarketEntry(date: now, payload: nil, updatedAt: nil, stale: true)
    }

    private static func decode(_ data: Data) -> MarketPayload? {
        try? JSONDecoder().decode(MarketPayload.self, from: data)
    }
}

struct MarketWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "top.wisdomhqq.stocks.market",
                               provider: MarketProvider()) { entry in
            MarketWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 行情速览")
        .description("指数与自选涨跌，交易时段刷新。")
        .supportedFamilies([.systemMedium, .systemSmall])
    }
}

struct MarketWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: MarketEntry

    private let upColor = Color(red: 229.0 / 255, green: 50.0 / 255,
                                blue: 45.0 / 255)   // A股红涨
    private let downColor = Color(red: 18.0 / 255, green: 161.0 / 255,
                                  blue: 80.0 / 255) // 绿跌

    var body: some View {
        content
            .containerBackground(for: .widget) { workBackground(colorScheme) }
            .widgetURL(URL(string: "stockslive://market"))
            .unredacted()
    }

    @ViewBuilder
    private var content: some View {
        if let p = entry.payload {
            if family == .systemSmall {
                small(p)
            } else {
                medium(p)
            }
        } else {
            VStack(alignment: .leading, spacing: 6) {
                WorkHeader(title: "行情速览", icon: "chart.line.uptrend.xyaxis")
                Spacer(minLength: 0)
                Text("打开日刊自动同步").font(.headline)
                Text(entry.notice ?? "打开一次日刊，登录后自动同步")
                    .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }

    private func medium(_ p: MarketPayload) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 4) {
                Image(systemName: "chart.line.uptrend.xyaxis")
                    .font(.caption).foregroundStyle(.secondary)
                Text("行情速览").font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                if let state = p.market_state, !state.isEmpty {
                    Text(state).font(.caption2).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                AIButton()
            }
            HStack(spacing: 10) {
                ForEach(Array((p.indices ?? []).prefix(3).indices), id: \.self) { i in
                    indexCell((p.indices ?? [])[i])
                }
            }
            Divider()
            VStack(spacing: 4) {
                ForEach(Array((p.rows ?? []).prefix(3).indices), id: \.self) { i in
                    rowLine((p.rows ?? [])[i])
                }
                if (p.rows ?? []).isEmpty {
                    Text("暂无自选，打开日刊添加")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func small(_ p: MarketPayload) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkHeader(title: "行情", icon: "chart.line.uptrend.xyaxis")
            Spacer(minLength: 0)
            ForEach(Array((p.indices ?? []).prefix(3).indices), id: \.self) { i in
                rowLine((p.indices ?? [])[i])
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func indexCell(_ r: MarketPayload.Row) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(r.name ?? "").font(.caption2).foregroundStyle(.secondary)
                .lineLimit(1)
            Text(priceText(r.price))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit().lineLimit(1).minimumScaleFactor(0.8)
            Text(pctText(r.pct))
                .font(.caption.weight(.semibold))
                .foregroundStyle(pctColor(r.pct))
                .monospacedDigit().lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func rowLine(_ r: MarketPayload.Row) -> some View {
        HStack(spacing: 6) {
            Text(r.name ?? r.code ?? "")
                .font(.caption).lineLimit(1)
            Spacer(minLength: 0)
            Text(priceText(r.price))
                .font(.caption).monospacedDigit()
            Text(pctText(r.pct))
                .font(.caption.weight(.semibold))
                .foregroundStyle(pctColor(r.pct))
                .monospacedDigit()
                .frame(width: 62, alignment: .trailing)
        }
    }

    private func priceText(_ v: Double?) -> String {
        guard let v else { return "—" }
        return v >= 100 ? String(format: "%.0f", v)
                        : String(format: "%.2f", v)
    }

    private func pctText(_ v: Double?) -> String {
        guard let v else { return "—" }
        return String(format: "%+.2f%%", v)
    }

    private func pctColor(_ v: Double?) -> Color {
        guard let v, v != 0 else { return .secondary }
        return v > 0 ? upColor : downColor
    }
}
