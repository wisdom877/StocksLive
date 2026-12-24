import SwiftUI
import MediaPlayer

/// 六页原生待机轮播：日程、行情、时钟、健康、音乐、时钟日程。
/// 全屏内容保持轻量，手势切页；退出使用明确按钮，避免页面控件被全屏点击手势吞掉。
///
/// D6 待机强制深色：设置开关 @AppStorage "standby.forceDark"（默认开）。
/// 开 = 恒黑底白字（夜间/床头）；关 = 背景跟随系统，主文字色随明暗翻转。
/// 所有前景色统一走 fg / fg.opacity(...)，背景走 bgColor、卡片走 cardColor，
/// 不再写死 .white —— 浅色下才不会白字白底。
///
/// F6 晨间恢复：读 UserDefaults "health.recoveryScore"（0–100）与
/// "health.sleepMinutes"（分钟），由 HealthBridge 另一路写入；用 @AppStorage
/// 哨兵 -1 表示无数据，无数据时健康页/时钟页都不显示对应区块（容错）。
struct StandbyView: View {
    @EnvironmentObject private var auth: AuthStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @StateObject private var store = MarketStore()
    @State private var bpm = HeartRateCenter.shared.current()
    @State private var page = 0
    @AppStorage("standby.forceDark") private var forceDark = true
    @AppStorage("health.recoveryScore") private var recoveryScore = -1.0
    @AppStorage("health.sleepMinutes") private var sleepMinutes = -1.0

    private static let day: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "zh_CN")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai"); f.dateFormat = "M月d日 EEEE"
        return f
    }()

    // MARK: - D6 主题变量

    private var isDark: Bool { forceDark || colorScheme == .dark }
    private var bgColor: Color { forceDark ? .black : Color(.systemBackground) }
    /// 主文字色：深底白字 / 浅底黑字，次级文字一律 fg.opacity(x)。
    private var fg: Color { isDark ? .white : .black }
    private var cardColor: Color { fg.opacity(0.07) }

    // MARK: - F6 健康数据（容错：<0 视为无数据）

    private var recovery: Int? {
        recoveryScore >= 0 ? Int(min(max(recoveryScore, 0), 100).rounded()) : nil
    }
    private var sleepText: String? {
        guard sleepMinutes > 0 else { return nil }
        let total = Int(sleepMinutes.rounded())
        let h = total / 60, m = total % 60
        if h > 0 && m > 0 { return "\(h)小时\(m)分" }
        if h > 0 { return "\(h)小时" }
        return "\(m)分钟"
    }
    /// 时钟页晨间一行：有哪项拼哪项，都没有返回 nil 不显示。
    private var morningLine: String? {
        var parts: [String] = []
        if let sleepText { parts.append("昨夜睡眠 \(sleepText)") }
        if let recovery { parts.append("恢复 \(recovery) 分") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            bgColor.ignoresSafeArea()
            TabView(selection: $page) {
                schedulePage.tag(0)
                marketPage.tag(1)
                clockPage(subtitle: Self.day.string(from: Date())).tag(2)
                healthPage.tag(3)
                musicPage.tag(4)
                clockAndSchedulePage.tag(5)
            }
            .tabViewStyle(.page(indexDisplayMode: .always))
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(fg.opacity(0.8)).padding(12)
                    .background(.ultraThinMaterial, in: Circle())
            }
            .padding(.top, 12).padding(.trailing, 16)
            .accessibilityLabel("退出待机")
        }
        .statusBarHidden()
        .task { await store.load(token: auth.token) }
        .onAppear { MusicNow.shared.command(["act": "start"]) }
        .onDisappear { BleHeart.shared.stop() }
        .onReceive(NotificationCenter.default.publisher(for: HeartRateCenter.didUpdate)) { _ in
            bpm = HeartRateCenter.shared.current()
        }
    }

    private var schedulePage: some View {
        VStack(spacing: 24) {
            Spacer()
            Text("今天").font(.system(size: 20, weight: .medium)).foregroundStyle(fg.opacity(0.55))
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                Text(Self.day.string(from: ctx.date)).font(.system(size: 34, weight: .light, design: .rounded)).foregroundStyle(fg)
            }
            VStack(spacing: 12) {
                Label("今日安排", systemImage: "calendar").font(.headline).foregroundStyle(fg.opacity(0.85))
                Text("暂无日程").font(.system(size: 15)).foregroundStyle(fg.opacity(0.45))
            }
            .padding(24).frame(maxWidth: 420).background(cardColor, in: RoundedRectangle(cornerRadius: 24))
            Spacer()
            pageHint
        }.padding(24)
    }

    private var marketPage: some View {
        VStack(spacing: 20) {
            Spacer()
            Text("自选行情").font(.system(size: 20, weight: .medium)).foregroundStyle(fg.opacity(0.55))
            HStack(spacing: 10) {
                ForEach(store.rows.prefix(3)) { q in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(q.name).font(.system(size: 12)).foregroundStyle(fg.opacity(0.55)).lineLimit(1)
                        Text(q.price.map { String(format: "%.2f", $0) } ?? "—")
                            .font(.system(size: 21, weight: .medium, design: .rounded)).monospacedDigit().foregroundStyle(fg)
                        Text(q.changePct.map { String(format: "%@%.2f%%", $0 > 0 ? "+" : "", $0) } ?? "—")
                            .font(.system(size: 12, weight: .medium, design: .rounded)).monospacedDigit()
                            .foregroundStyle(q.changePct.map { $0 >= 0 ? Tokens.up : Tokens.down } ?? fg)
                    }.frame(maxWidth: .infinity, alignment: .leading).padding(14)
                        .background(cardColor, in: RoundedRectangle(cornerRadius: 18))
                }
            }.frame(maxWidth: 520)
            Spacer(); pageHint
        }.padding(24)
    }

    private func clockPage(subtitle: String) -> some View {
        VStack(spacing: 8) {
            Spacer()
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                Text(ctx.date.formatted(date: .omitted, time: .shortened))
                    .font(.system(size: 100, weight: .ultraLight, design: .rounded)).monospacedDigit().foregroundStyle(fg)
            }
            Text(subtitle).font(.system(size: 16)).foregroundStyle(fg.opacity(0.5))
            // F6 晨间页概念：副标题下显示昨夜睡眠与恢复分（有数据时才出现）
            if let morningLine {
                Text(morningLine)
                    .font(.system(size: 15, weight: .medium, design: .rounded)).monospacedDigit()
                    .foregroundStyle(fg.opacity(0.75))
                    .padding(.horizontal, 16).padding(.vertical, 8)
                    .background(cardColor, in: Capsule())
                    .padding(.top, 10)
            }
            Spacer(); pageHint
        }.padding(24)
    }

    private var clockAndSchedulePage: some View {
        VStack(spacing: 22) {
            Spacer()
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                VStack(spacing: 8) {
                    Text(ctx.date.formatted(date: .omitted, time: .shortened))
                        .font(.system(size: 76, weight: .ultraLight, design: .rounded)).monospacedDigit().foregroundStyle(fg)
                    Text(Self.day.string(from: ctx.date)).font(.system(size: 15)).foregroundStyle(fg.opacity(0.5))
                }
            }
            Label("今天的日程", systemImage: "calendar").font(.headline).foregroundStyle(fg.opacity(0.8))
            Text("暂无日程").font(.system(size: 14)).foregroundStyle(fg.opacity(0.42))
            Spacer(); pageHint
        }.padding(24)
    }

    private var healthPage: some View {
        VStack(spacing: 18) {
            Spacer()
            Image(systemName: "heart.fill").font(.system(size: 32)).foregroundStyle(.pink)
            Text("心率").font(.system(size: 18)).foregroundStyle(fg.opacity(0.55))
            Text(bpm.map(String.init) ?? "—").font(.system(size: 84, weight: .thin, design: .rounded)).monospacedDigit().foregroundStyle(fg)
            Text(bpm == nil ? "开启健康数据或连接蓝牙心率设备" : "次 / 分钟")
                .font(.system(size: 14)).foregroundStyle(fg.opacity(0.45))
            // F6 恢复评分 + 睡眠时长（HealthBridge 写入，无数据不显示）
            if recovery != nil || sleepText != nil {
                HStack(spacing: 10) {
                    if let recovery {
                        healthStat(title: "恢复评分", value: "\(recovery)", unit: "分")
                    }
                    if let sleepText {
                        healthStat(title: "昨夜睡眠", value: sleepText, unit: nil)
                    }
                }
                .frame(maxWidth: 420)
            }
            HStack {
                Button("健康数据") { HealthBridge.shared.start() }.buttonStyle(.bordered).tint(fg)
                Button("蓝牙心率") { BleHeart.shared.start() }.buttonStyle(.bordered).tint(fg)
            }
            Spacer(); pageHint
        }.padding(24)
    }

    private func healthStat(title: String, value: String, unit: String?) -> some View {
        VStack(spacing: 6) {
            Text(title).font(.system(size: 12)).foregroundStyle(fg.opacity(0.55))
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(value).font(.system(size: 30, weight: .medium, design: .rounded)).monospacedDigit().foregroundStyle(fg)
                if let unit {
                    Text(unit).font(.system(size: 13)).foregroundStyle(fg.opacity(0.5))
                }
            }
        }
        .frame(maxWidth: .infinity).padding(.vertical, 16)
        .background(cardColor, in: RoundedRectangle(cornerRadius: 18))
    }

    private var musicPage: some View {
        VStack(spacing: 18) {
            Spacer()
            Image(systemName: "music.note").font(.system(size: 36)).foregroundStyle(.mint)
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                let item = MPMusicPlayerController.systemMusicPlayer.nowPlayingItem
                VStack(spacing: 8) {
                    Text(item?.title ?? "当前没有播放内容").font(.system(size: 22, weight: .medium)).foregroundStyle(fg).lineLimit(1)
                    Text(item?.artist ?? "音乐").font(.system(size: 15)).foregroundStyle(fg.opacity(0.5)).lineLimit(1)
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
            Image(systemName: symbol).font(.system(size: 22, weight: .medium)).foregroundStyle(fg)
                .frame(width: 58, height: 58).background(fg.opacity(0.12), in: Circle())
        }
    }

    private var pageHint: some View {
        Text("左右滑动切换 · 第 \(page + 1) / 6 页").font(.system(size: 12)).foregroundStyle(fg.opacity(0.32)).padding(.bottom, 16)
    }
}
