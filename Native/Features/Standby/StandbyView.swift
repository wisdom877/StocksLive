import SwiftUI
import MediaPlayer

/// 六页原生待机轮播：日程、行情、时钟、健康、音乐、时钟日程。
/// 全屏内容保持轻量，手势切页；退出使用明确按钮，避免页面控件被全屏点击手势吞掉。
struct StandbyView: View {
    @EnvironmentObject private var auth: AuthStore
    @Environment(\.dismiss) private var dismiss
    @StateObject private var store = MarketStore()
    @StateObject private var work = WorkStore()
    @StateObject private var dashboard = StandbyDashboardStore()
    @State private var bpm = HeartRateCenter.shared.current()
    @State private var page = 0
    @State private var month = Date()

    private let weekdays = ["一", "二", "三", "四", "五", "六", "日"]

    private static let day: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "zh_CN")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai"); f.dateFormat = "M月d日 EEEE"
        return f
    }()

    private static let time: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "zh_CN")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai"); f.dateFormat = "HH:mm"
        return f
    }()

    private static let second: DateFormatter = {
        let f = DateFormatter(); f.timeZone = TimeZone(identifier: "Asia/Shanghai"); f.dateFormat = "ss"
        return f
    }()

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            TabView(selection: $page) {
                schedulePage.tag(0)
                marketPage.tag(1)
                clockPage(subtitle: Self.day.string(from: Date())).tag(2)
                fitnessPage.tag(3)
                musicPage.tag(4)
                clockAndSchedulePage.tag(5)
            }
            .tabViewStyle(.page(indexDisplayMode: .always))
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.8)).padding(12)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .padding(.top, 12).padding(.trailing, 16)
            .accessibilityLabel("退出待机")
        }
        .statusBarHidden()
        .task {
            while !Task.isCancelled {
                await store.load(token: auth.token)
                await work.load(token: auth.token)
                await dashboard.load(token: auth.token)
                try? await Task.sleep(for: .seconds(60))
            }
        }
        .onAppear { MusicNow.shared.command(["act": "start"]) }
        .onDisappear { BleHeart.shared.stop() }
        .onReceive(NotificationCenter.default.publisher(for: HeartRateCenter.didUpdate)) { _ in
            bpm = HeartRateCenter.shared.current()
        }
    }

    private var schedulePage: some View {
        VStack(spacing: 16) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(Self.day.string(from: Date())).font(.system(size: 18, weight: .medium)).foregroundStyle(.white)
                    Text("日历与今日概览").font(.system(size: 12)).foregroundStyle(.white.opacity(0.45))
                }
                Spacer()
                Button { shiftMonth(-1) } label: { Image(systemName: "chevron.left") }
                Text(month.formatted(.dateTime.year().month())).font(.system(size: 14, weight: .medium)).frame(minWidth: 88)
                Button { shiftMonth(1) } label: { Image(systemName: "chevron.right") }
            }
            .buttonStyle(.plain).foregroundStyle(.white.opacity(0.78))
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 7), spacing: 5) {
                ForEach(weekdays, id: \.self) { Text($0).font(.system(size: 11)).foregroundStyle(.white.opacity(0.4)).frame(maxWidth: .infinity) }
                ForEach(Array(monthCells.enumerated()), id: \.offset) { item in
                    let date = item.element
                    if let date {
                        let isToday = Calendar.current.isDateInToday(date)
                        Text(date.formatted(.dateTime.day()))
                            .font(.system(size: 13, weight: isToday ? .semibold : .regular))
                            .foregroundStyle(isToday ? .black : .white.opacity(0.82))
                            .frame(maxWidth: .infinity, minHeight: 30)
                            .background(isToday ? Color.white : .clear, in: Circle())
                    } else { Color.clear.frame(height: 30) }
                }
            }
            HStack(spacing: 10) {
                summaryChip("待办", value: "\(work.pending.count) 项", icon: "checklist")
                summaryChip("每日提醒", value: "\(work.daily.count) 条", icon: "bell")
                summaryChip("未读提醒", value: dashboard.snapshot?.alertUnread.map { String($0) } ?? "—", icon: "waveform.path")
            }
            .padding(14).background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 20))
            Spacer(minLength: 0)
            pageHint
        }.padding(.horizontal, 24).padding(.vertical, 50).frame(maxWidth: 620)
    }

    private var marketPage: some View {
        VStack(spacing: 16) {
            Spacer()
            Text("今日 · 行情").font(.system(size: 18, weight: .medium)).foregroundStyle(.white.opacity(0.58))
            Text(signed(dashboard.snapshot?.hold?.today))
                .font(.system(size: 56, weight: .light, design: .rounded)).monospacedDigit()
                .foregroundStyle(pnlColor(dashboard.snapshot?.hold?.today))
            Text("今日盈亏").font(.system(size: 13)).foregroundStyle(.white.opacity(0.45))
            HStack(spacing: 8) {
                summaryChip("市值", value: money(dashboard.snapshot?.hold?.marketValue), icon: "chart.pie")
                summaryChip("浮动", value: percent(dashboard.snapshot?.hold?.percent), icon: "chart.line.uptrend.xyaxis")
                summaryChip("持仓", value: "\(dashboard.snapshot?.hold?.count ?? store.hold.count) 只", icon: "square.stack")
            }.frame(maxWidth: 560)
            HStack(spacing: 10) {
                rankCard("领涨", name: dashboard.snapshot?.lead?.name, percent: dashboard.snapshot?.lead?.percent)
                rankCard("领跌", name: dashboard.snapshot?.lag?.name, percent: dashboard.snapshot?.lag?.percent)
            }.frame(maxWidth: 560)
            HStack(spacing: 10) {
                ForEach(store.rows.prefix(3)) { q in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(q.name).font(.system(size: 12)).foregroundStyle(.white.opacity(0.55)).lineLimit(1)
                        Text(q.price.map { String(format: "%.2f", $0) } ?? "—")
                            .font(.system(size: 21, weight: .medium, design: .rounded)).monospacedDigit().foregroundStyle(.white)
                        Text(q.changePct.map { String(format: "%@%.2f%%", $0 > 0 ? "+" : "", $0) } ?? "—")
                            .font(.system(size: 12, weight: .medium, design: .rounded)).monospacedDigit()
                            .foregroundStyle(q.changePct.map { $0 >= 0 ? Tokens.up : Tokens.down } ?? .white)
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
                        .background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 18))
                }
            }.frame(maxWidth: 560)
            Spacer(); pageHint
        }.padding(24)
    }

    private func clockPage(subtitle: String) -> some View {
        VStack(spacing: 8) {
            Spacer()
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                HStack(alignment: .lastTextBaseline, spacing: 6) {
                    Text(Self.time.string(from: ctx.date))
                        .font(.system(size: 96, weight: .ultraLight, design: .rounded))
                        .monospacedDigit().foregroundStyle(.white)
                    Text(Self.second.string(from: ctx.date))
                        .font(.system(size: 24, weight: .light, design: .rounded))
                        .monospacedDigit().foregroundStyle(.white.opacity(0.42)).padding(.bottom, 16)
                }
            }
            Text(subtitle).font(.system(size: 16)).foregroundStyle(.white.opacity(0.5))
            Spacer(); pageHint
        }.padding(24)
    }

    private var clockAndSchedulePage: some View {
        VStack(spacing: 22) {
            Spacer()
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                VStack(spacing: 8) {
                    Text(Self.time.string(from: ctx.date))
                        .font(.system(size: 76, weight: .ultraLight, design: .rounded)).monospacedDigit().foregroundStyle(.white)
                    Text(Self.day.string(from: ctx.date)).font(.system(size: 15)).foregroundStyle(.white.opacity(0.5))
                }
            }
            Label("今天的日程", systemImage: "calendar").font(.headline).foregroundStyle(.white.opacity(0.8))
            if todayTasks.isEmpty {
                Text("今天没有安排").font(.system(size: 14)).foregroundStyle(.white.opacity(0.42))
            } else {
                VStack(spacing: 8) {
                    ForEach(todayTasks.prefix(4)) { task in
                        HStack(spacing: 12) {
                            Text(String(task.dueAt.suffix(5))).font(.system(size: 12, design: .monospaced)).foregroundStyle(.white.opacity(0.45))
                            Text(task.title).font(.system(size: 14)).foregroundStyle(.white.opacity(0.88)).lineLimit(1)
                            Spacer(minLength: 0)
                        }.padding(.horizontal, 14).padding(.vertical, 10)
                            .background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 14))
                    }
                    if todayTasks.count > 4 { Text("还有 \(todayTasks.count - 4) 项未完成").font(.system(size: 12)).foregroundStyle(.white.opacity(0.4)) }
                }.frame(maxWidth: 480)
            }
            Spacer(); pageHint
        }.padding(24)
    }

    private var fitnessPage: some View {
        VStack(spacing: 18) {
            Spacer()
            Image(systemName: "figure.run").font(.system(size: 30)).foregroundStyle(.mint)
            Text("体能训练").font(.system(size: 18)).foregroundStyle(.white.opacity(0.55))
            Text("没有进行中的训练").font(.system(size: 14)).foregroundStyle(.white.opacity(0.55))
            Text(bpm.map(String.init) ?? "—").font(.system(size: 84, weight: .thin, design: .rounded)).monospacedDigit().foregroundStyle(.white)
            Text(bpm.map { "次 / 分钟 · \(heartZone($0))" } ?? "心率未接入")
                .font(.system(size: 14)).foregroundStyle(.white.opacity(0.45))
            HStack {
                Button("健康数据") { HealthBridge.shared.start() }.buttonStyle(.bordered).tint(.white)
                Button("蓝牙心率") { BleHeart.shared.start() }.buttonStyle(.bordered).tint(.white)
            }
            Spacer(); pageHint
        }.padding(24)
    }

    private var musicPage: some View {
        VStack(spacing: 18) {
            Spacer()
            Image(systemName: "music.note").font(.system(size: 36)).foregroundStyle(.mint)
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                let item = MPMusicPlayerController.systemMusicPlayer.nowPlayingItem
                VStack(spacing: 8) {
                    Text(item?.title ?? "当前没有播放内容").font(.system(size: 22, weight: .medium)).foregroundStyle(.white).lineLimit(1)
                    Text(item?.artist ?? "音乐").font(.system(size: 15)).foregroundStyle(.white.opacity(0.5)).lineLimit(1)
                }
            }
            HStack(spacing: 30) {
                musicButton("backward.end.fill", act: "prev")
                musicButton("playpause.fill", act: "toggle")
                musicButton("forward.end.fill", act: "next")
            }
            Spacer(); pageHint
        }.padding(24)
    }

    private func musicButton(_ symbol: String, act: String) -> some View {
        Button { MusicNow.shared.command(["act": act]) } label: {
            Image(systemName: symbol).font(.system(size: 22, weight: .medium)).foregroundStyle(.white)
                .frame(width: 58, height: 58).background(.white.opacity(0.12), in: Circle())
        }
    }

    private var pageHint: some View {
        Text("左右滑动切换 · 第 \(page + 1) / 6 页").font(.system(size: 12)).foregroundStyle(.white.opacity(0.32)).padding(.bottom, 16)
    }

    private var monthCells: [Date?] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Shanghai") ?? .current
        calendar.firstWeekday = 2
        guard let interval = calendar.dateInterval(of: .month, for: month),
              let days = calendar.range(of: .day, in: .month, for: month) else { return [] }
        let lead = (calendar.component(.weekday, from: interval.start) + 5) % 7
        let monthDates = days.compactMap { calendar.date(byAdding: .day, value: $0 - 1, to: interval.start) }.map { Optional($0) }
        let dates: [Date?] = Array(repeating: nil, count: lead) + monthDates
        return dates + Array(repeating: nil, count: (7 - dates.count % 7) % 7)
    }

    private var todayTasks: [WorkTask] {
        let today = WorkStore.dateString(Date())
        return work.tasks.filter { !$0.isDone && $0.dueAt.hasPrefix(today) }.sorted { $0.dueAt < $1.dueAt }
    }

    private func shiftMonth(_ amount: Int) {
        month = Calendar.current.date(byAdding: .month, value: amount, to: month) ?? month
        Haptic.select()
    }

    private func summaryChip(_ title: String, value: String, icon: String) -> some View {
        VStack(spacing: 6) {
            Image(systemName: icon).font(.system(size: 12)).foregroundStyle(.white.opacity(0.45))
            Text(value).font(.system(size: 13, weight: .medium, design: .rounded)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
            Text(title).font(.system(size: 10)).foregroundStyle(.white.opacity(0.4))
        }.frame(maxWidth: .infinity)
    }

    private func rankCard(_ title: String, name: String?, percent: Double?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 11)).foregroundStyle(.white.opacity(0.42))
            Text(name ?? "—").font(.system(size: 13, weight: .medium)).foregroundStyle(.white.opacity(0.84)).lineLimit(1)
            Text(percent.map { signed($0) + "%" } ?? "—").font(.system(size: 13, weight: .medium, design: .rounded)).foregroundStyle(pnlColor(percent))
        }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 16))
    }

    private func signed(_ value: Double?) -> String {
        guard let value else { return "—" }
        return String(format: "%@%.2f", value > 0 ? "+" : "", value)
    }

    private func money(_ value: Double?) -> String {
        guard let value else { return "—" }
        return String(format: "%.2f", value)
    }

    private func percent(_ value: Double?) -> String {
        guard let value else { return "—" }
        return String(format: "%@%.2f%%", value > 0 ? "+" : "", value)
    }

    private func pnlColor(_ value: Double?) -> Color {
        guard let value else { return .white.opacity(0.75) }
        return value >= 0 ? Tokens.up : Tokens.down
    }

    private func heartZone(_ value: Int) -> String {
        let percent = Double(value) / 190 * 100
        switch percent {
        case ..<50: return "静息"
        case ..<60: return "热身"
        case ..<70: return "燃脂"
        case ..<80: return "有氧"
        case ..<90: return "无氧"
        default: return "极限"
        }
    }
}
