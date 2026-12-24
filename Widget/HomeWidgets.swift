import WidgetKit
import SwiftUI

// MARK: - 桌面 / 锁屏小组件（F1 / F2）
//
// 数据只来自 App Group 里的 WidgetSnapshot（App 加载成功后写入），
// 扩展本身不联网、不读 token。时间线 30 分钟一刷；倒计时交给
// Text(timerInterval:) 由系统逐秒走，不靠时间线刷新。
// 配色中性黑白灰，只有涨跌数字带红 / 绿。

struct SnapEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

struct SnapProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapEntry {
        SnapEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (SnapEntry) -> Void) {
        completion(SnapEntry(date: Date(), snapshot: WidgetSnapshot.read()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapEntry>) -> Void) {
        let now = Date()
        let entry = SnapEntry(date: now, snapshot: WidgetSnapshot.read())
        completion(Timeline(entries: [entry],
                            policy: .after(now.addingTimeInterval(30 * 60))))
    }
}

/// F1 桌面：systemSmall 下一提醒 + 倒计时；systemMedium 四格总览。
struct StocksHomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "com.example.stocks.home", provider: SnapProvider()) { entry in
            SnapWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 今日")
        .description("下一提醒、今日安排、持仓与指数涨跌。")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

/// F2 锁屏：圆形剩余时间 / 指数涨跌，矩形下一提醒，行内一行。
struct StocksLockWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "com.example.stocks.lock", provider: SnapProvider()) { entry in
            SnapWidgetView(entry: entry)
        }
        .configurationDisplayName("日刊 · 锁屏")
        .description("下一提醒还剩多久，或指数涨跌。")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

// MARK: - 视图

struct SnapWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: SnapEntry

    var body: some View {
        content
            .containerBackground(for: .widget) { background }
    }

    @ViewBuilder
    private var background: some View {
        switch family {
        case .accessoryCircular:
            AccessoryWidgetBackground()
        case .accessoryRectangular, .accessoryInline:
            Color.clear
        default:
            // 中性底：浅色纯白、深色近黑，文字走 primary/secondary 自动适配
            colorScheme == .dark
                ? Color(red: 0.05, green: 0.05, blue: 0.06)
                : Color.white
        }
    }

    @ViewBuilder
    private var content: some View {
        switch family {
        case .systemMedium:
            mediumView
        case .accessoryCircular:
            circularView
        case .accessoryRectangular:
            rectangularView
        case .accessoryInline:
            inlineView
        default:
            smallView
        }
    }

    private var snap: WidgetSnapshot? { entry.snapshot }

    // MARK: systemSmall

    @ViewBuilder
    private var smallView: some View {
        if let s = snap {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 4) {
                    Image(systemName: "bell")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .widgetAccentable()
                    Text("下一提醒")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                    if s.todayPending > 0 {
                        Text("今日 \(s.todayPending)")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                }
                if let title = s.nextTitle, let at = s.nextAt {
                    Text(title)
                        .font(.headline)
                        .lineLimit(2)
                    Spacer(minLength: 0)
                    countdownText(at)
                        .font(.system(size: 28, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                    Text(snapTimeText(at, now: entry.date))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    Text("暂无提醒")
                        .font(.headline)
                    Spacer(minLength: 0)
                    if let pct = s.indexPct {
                        HStack(spacing: 4) {
                            Text(s.indexName ?? "指数")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Text(snapPctText(pct))
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(snapPctColor(pct))
                                .monospacedDigit()
                        }
                    } else {
                        Text("今日待办 \(s.todayPending) 项")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        } else {
            noDataView
        }
    }

    /// 24 小时内走系统逐秒倒计时；更远的直接给日期，免得出现 49:12:00。
    @ViewBuilder
    private func countdownText(_ at: Date) -> some View {
        if at <= entry.date {
            Text("已到时")
        } else if at.timeIntervalSince(entry.date) < 24 * 3600 {
            Text(timerInterval: entry.date...at, countsDown: true)
        } else {
            Text(snapTimeText(at, now: entry.date))
        }
    }

    // MARK: systemMedium

    @ViewBuilder
    private var mediumView: some View {
        if let s = snap {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())],
                      spacing: 10) {
                SnapCell(label: "今日安排",
                         value: "\(s.todayPending)",
                         sub: "项待办")
                SnapCell(label: "下一提醒",
                         value: s.nextTitle ?? "暂无",
                         sub: s.nextAt.map { snapTimeText($0, now: entry.date) } ?? "今日已清空",
                         valueSize: 16)
                SnapCell(label: "持仓涨跌",
                         value: s.holdPct.map { snapPctText($0) } ?? "—",
                         sub: "平均涨跌",
                         valueColor: s.holdPct.map(snapPctColor) ?? .primary)
                SnapCell(label: s.indexName ?? "指数",
                         value: s.indexPrice.map { String(format: "%.2f", $0) } ?? "—",
                         sub: s.indexPct.map { snapPctText($0) } ?? "暂无行情",
                         subColor: s.indexPct.map(snapPctColor) ?? .secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            noDataView
        }
    }

    // MARK: accessoryCircular

    @ViewBuilder
    private var circularView: some View {
        if let s = snap, let at = s.nextAt, s.nextTitle != nil {
            let remain = at.timeIntervalSince(entry.date)
            VStack(spacing: 0) {
                Image(systemName: "bell")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
                    .widgetAccentable()
                if remain <= 0 {
                    Text("已到时")
                        .font(.system(size: 15, weight: .semibold, design: .rounded))
                    Text("提醒")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else if remain >= 3600 {
                    Text("\(Int((remain / 3600).rounded(.up)))")
                        .font(.system(size: 22, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                    Text("小时后")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    Text("\(max(1, Int((remain / 60).rounded(.up))))")
                        .font(.system(size: 22, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                    Text("分钟后")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
        } else if let s = snap, let pct = s.indexPct {
            VStack(spacing: 0) {
                Text(snapPctText(pct, withPercent: false))
                    .font(.system(size: 16, weight: .semibold, design: .rounded))
                    .foregroundStyle(snapPctColor(pct))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.55)
                Text("% \(s.indexName ?? "指数")")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
        } else if snap != nil {
            VStack(spacing: 0) {
                Text("—")
                    .font(.system(size: 20, weight: .semibold, design: .rounded))
                Text("暂无提醒")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        } else {
            VStack(spacing: 0) {
                Text("打开")
                    .font(.system(size: 13, weight: .semibold))
                Text("日刊同步")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
    }

    // MARK: accessoryRectangular

    @ViewBuilder
    private var rectangularView: some View {
        if let s = snap, let title = s.nextTitle, let at = s.nextAt {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Image(systemName: "bell")
                        .font(.caption)
                        .widgetAccentable()
                    Text(title)
                        .font(.headline)
                        .lineLimit(1)
                }
                if at > entry.date {
                    (Text(snapTimeText(at, now: entry.date) + " · ")
                        + Text(at, style: .relative))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                } else {
                    Text(snapTimeText(at, now: entry.date) + " · 已到时")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else if let s = snap, let pct = s.indexPct {
            VStack(alignment: .leading, spacing: 2) {
                Text(s.indexName ?? "指数")
                    .font(.headline)
                    .lineLimit(1)
                HStack(spacing: 4) {
                    if let price = s.indexPrice {
                        Text(String(format: "%.2f", price))
                            .monospacedDigit()
                    }
                    Text(snapPctText(pct))
                        .foregroundStyle(snapPctColor(pct))
                        .monospacedDigit()
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else if snap != nil {
            VStack(alignment: .leading, spacing: 2) {
                Text("暂无提醒")
                    .font(.headline)
                Text("今日待办 \(snap?.todayPending ?? 0) 项")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Text("打开日刊同步")
                .font(.headline)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: accessoryInline

    @ViewBuilder
    private var inlineView: some View {
        if let s = snap, let title = s.nextTitle, let at = s.nextAt {
            Label("\(snapClockText(at)) \(title)", systemImage: "bell")
        } else if let s = snap, let pct = s.indexPct {
            Label("\(s.indexName ?? "指数") \(snapPctText(pct))",
                  systemImage: "chart.line.uptrend.xyaxis")
        } else if snap != nil {
            Label("暂无提醒", systemImage: "bell.slash")
        } else {
            Label("打开日刊同步", systemImage: "arrow.triangle.2.circlepath")
        }
    }

    private var noDataView: some View {
        VStack(spacing: 6) {
            Image(systemName: "arrow.triangle.2.circlepath")
                .font(.title3)
                .foregroundStyle(.secondary)
                .widgetAccentable()
            Text("打开日刊同步")
                .font(.subheadline.weight(.medium))
            Text("打开一次 App 即可刷新")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// medium 四格里的一格：灰字标签 + 大字值 + 小字副行，底色中性灰。
private struct SnapCell: View {
    let label: String
    let value: String
    let sub: String
    var valueColor: Color = .primary
    var subColor: Color = .secondary
    var valueSize: CGFloat = 20

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(value)
                .font(.system(size: valueSize, weight: .semibold, design: .rounded))
                .foregroundStyle(valueColor)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            Text(sub)
                .font(.caption)
                .foregroundStyle(subColor)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Color.primary.opacity(0.06),
                    in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

// MARK: - 格式化（Asia/Shanghai 墙钟，与 App 内口径一致）

private let snapTimeZone = TimeZone(identifier: "Asia/Shanghai") ?? .current

private func snapFormatter(_ format: String) -> DateFormatter {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "zh_CN")
    f.timeZone = snapTimeZone
    f.dateFormat = format
    return f
}

private func snapClockText(_ date: Date) -> String {
    snapFormatter("HH:mm").string(from: date)
}

/// 今天 / 明天 / M月d日 + 时刻。
private func snapTimeText(_ date: Date, now: Date) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = snapTimeZone
    let clock = snapClockText(date)
    if calendar.isDate(date, inSameDayAs: now) { return "今天 \(clock)" }
    if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
       calendar.isDate(date, inSameDayAs: tomorrow) {
        return "明天 \(clock)"
    }
    return snapFormatter("M月d日 HH:mm").string(from: date)
}

/// 带符号涨跌幅：+1.23% / -0.45% / 0.00%。
private func snapPctText(_ pct: Double, withPercent: Bool = true) -> String {
    let sign = pct > 0 ? "+" : ""
    return String(format: "%@%.2f%@", sign, pct, withPercent ? "%" : "")
}

/// 涨红跌绿，只给数字用；平盘中性灰。
private func snapPctColor(_ pct: Double) -> Color {
    if pct > 0 { return Color(red: 0.93, green: 0.29, blue: 0.31) }
    if pct < 0 { return Color(red: 0.14, green: 0.66, blue: 0.45) }
    return .secondary
}
