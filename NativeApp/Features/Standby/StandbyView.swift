import SwiftUI

/// 待机：时钟/行情/今日/工作，纯黑低耗电，静态降频（分钟刷新）。
struct StandbyView: View {
    @State private var now = Date()
    @State private var market: JSONValue = .null
    @State private var work: JSONValue = .null
    private let timer = Timer.publish(every: 30, on: .main, in: .common).autoconnect()
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    VStack(spacing: 4) {
                        Text(now, format: .dateTime.hour().minute())
                            .font(.system(size: 72, weight: .thin)).monospacedDigit()
                        Text(now, format: .dateTime.month().day().weekday(.wide))
                            .foregroundStyle(.secondary)
                    }.padding(.top, 24)
                    GlassCard { VStack(alignment: .leading, spacing: 10) {
                        Text("行情").font(.headline)
                        ForEach(Array(market["indices"].arr.enumerated()), id: \.offset) { _, r in
                            HStack {
                                Text(r["name"].str ?? "—"); Spacer()
                                Text(pctText(r["pct"].num)).foregroundStyle(pctColor(r["pct"].num))
                                    .monospacedDigit()
                            }.frame(minHeight: 32)
                        }
                    } }
                    GlassCard { VStack(alignment: .leading, spacing: 8) {
                        Text("今日").font(.headline)
                        Text("安排待办 \(Int(work["arrange"]["todo"].num ?? 0)) · 班表 \(work["shift"]["today"].str ?? work["shift"]["label"].str ?? "休息")")
                            .foregroundStyle(.secondary)
                        if let f = work["focus"]["title"].str {
                            Label(f, systemImage: "timer")
                        }
                    } }
                }.padding(16)
            }
            .background(Color.black)
            .foregroundStyle(.white)
            .navigationTitle("待机")
            .task { await load() }
            .onReceive(timer) { now = $0 }
        }
        .preferredColorScheme(.dark)
    }
    private func load() async {
        if let v = try? await APIClient.shared.getJSON("widget/market") { market = v }
        if let v = try? await APIClient.shared.getJSON("widget/work") { work = v }
    }
}
