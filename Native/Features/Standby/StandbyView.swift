import SwiftUI

/// 原生待机：黑底大时钟 + 自选前三条 + 轻点退出。
/// 网页那套六页轮播、防误触、亮度联动依赖真机手感，先给最能站住的一页。
struct StandbyView: View {
    @EnvironmentObject private var auth: AuthStore
    @Environment(\.dismiss) private var dismiss
    @StateObject private var store = MarketStore()

    private static let hhmm: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_CN")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai")
        f.dateFormat = "HH:mm"
        return f
    }()

    private static let ss: DateFormatter = {
        let f = DateFormatter()
        f.timeZone = TimeZone(identifier: "Asia/Shanghai")
        f.dateFormat = "ss"
        return f
    }()

    private static let day: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_CN")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai")
        f.dateFormat = "M月d日 EEEE"
        return f
    }()

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            VStack(spacing: 0) {
                Spacer(minLength: 40)

                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    HStack(alignment: .lastTextBaseline, spacing: 6) {
                        Text(Self.hhmm.string(from: ctx.date))
                            .font(.system(size: 96, weight: .thin, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(.white)
                        Text(Self.ss.string(from: ctx.date))
                            .font(.system(size: 26, weight: .light, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(.white.opacity(0.45))
                            .padding(.bottom, 18)
                    }
                }

                Text(Self.day.string(from: Date()))
                    .font(.system(size: 15, weight: .regular))
                    .foregroundStyle(.white.opacity(0.5))
                    .padding(.top, 4)

                HStack(spacing: 10) {
                    ForEach(store.rows.prefix(3)) { q in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(q.name).font(.system(size: 12)).foregroundStyle(.white.opacity(0.55)).lineLimit(1)
                            Text(q.price.map { String(format: "%.2f", $0) } ?? "—")
                                .font(.system(size: 20, weight: .medium, design: .rounded))
                                .monospacedDigit()
                                .foregroundStyle(.white)
                            Text(q.changePct.map { String(format: "%@%.2f%%", $0 > 0 ? "+" : "", $0) } ?? "—")
                                .font(.system(size: 12, weight: .medium, design: .rounded))
                                .monospacedDigit()
                                .foregroundStyle(q.changePct.map { $0 >= 0 ? Tokens.up : Tokens.down } ?? .white)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .strokeBorder(.white.opacity(0.10), lineWidth: 0.7))
                    }
                }
                .padding(.top, 34)

                Spacer()

                Text("轻点任意处退出待机")
                    .font(.system(size: 12))
                    .foregroundStyle(.white.opacity(0.32))
                    .padding(.bottom, 26)
            }
            .padding(.horizontal, 24)
        }
        .contentShape(Rectangle())
        .onTapGesture { dismiss() }
        .statusBarHidden()
        .task { await store.load(token: auth.token) }
    }
}
