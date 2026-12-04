import SwiftUI
import MediaPlayer

/// 六页原生待机轮播：日程、行情、时钟、健康、音乐、时钟日程。
/// 全屏内容保持轻量，手势切页；退出使用明确按钮，避免页面控件被全屏点击手势吞掉。
struct StandbyView: View {
    @EnvironmentObject private var auth: AuthStore
    @Environment(\.dismiss) private var dismiss
    @StateObject private var store = MarketStore()
    @State private var bpm = HeartRateCenter.shared.current()
    @State private var page = 0

    private static let day: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "zh_CN")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai"); f.dateFormat = "M月d日 EEEE"
        return f
    }()

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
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
                    .foregroundStyle(.white.opacity(0.8)).padding(12)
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
            Text("今天").font(.system(size: 20, weight: .medium)).foregroundStyle(.white.opacity(0.55))
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                Text(Self.day.string(from: ctx.date)).font(.system(size: 34, weight: .light, design: .rounded)).foregroundStyle(.white)
            }
            VStack(spacing: 12) {
                Label("今日安排", systemImage: "calendar").font(.headline).foregroundStyle(.white.opacity(0.85))
                Text("暂无日程").font(.system(size: 15)).foregroundStyle(.white.opacity(0.45))
            }
            .padding(24).frame(maxWidth: 420).background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 24))
            Spacer()
            pageHint
        }.padding(24)
    }

    private var marketPage: some View {
        VStack(spacing: 20) {
            Spacer()
            Text("自选行情").font(.system(size: 20, weight: .medium)).foregroundStyle(.white.opacity(0.55))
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
            }.frame(maxWidth: 520)
            Spacer(); pageHint
        }.padding(24)
    }

    private func clockPage(subtitle: String) -> some View {
        VStack(spacing: 8) {
            Spacer()
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                Text(ctx.date.formatted(date: .omitted, time: .shortened))
                    .font(.system(size: 100, weight: .ultraLight, design: .rounded)).monospacedDigit().foregroundStyle(.white)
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
                    Text(ctx.date.formatted(date: .omitted, time: .shortened))
                        .font(.system(size: 76, weight: .ultraLight, design: .rounded)).monospacedDigit().foregroundStyle(.white)
                    Text(Self.day.string(from: ctx.date)).font(.system(size: 15)).foregroundStyle(.white.opacity(0.5))
                }
            }
            Label("今天的日程", systemImage: "calendar").font(.headline).foregroundStyle(.white.opacity(0.8))
            Text("暂无日程").font(.system(size: 14)).foregroundStyle(.white.opacity(0.42))
            Spacer(); pageHint
        }.padding(24)
    }

    private var healthPage: some View {
        VStack(spacing: 18) {
            Spacer()
            Image(systemName: "heart.fill").font(.system(size: 32)).foregroundStyle(.pink)
            Text("心率").font(.system(size: 18)).foregroundStyle(.white.opacity(0.55))
            Text(bpm.map(String.init) ?? "—").font(.system(size: 84, weight: .thin, design: .rounded)).monospacedDigit().foregroundStyle(.white)
            Text(bpm == nil ? "开启健康数据或连接蓝牙心率设备" : "次 / 分钟")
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
}
