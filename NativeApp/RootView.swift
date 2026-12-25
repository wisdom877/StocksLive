import SwiftUI

/// 纯原生根视图（一期）：四 Tab 与现版底栏一致（行情/工作/新闻/待机），
/// 工作与待机二/四期落地，一期占位说明不造假。iOS 26 系统 Liquid Glass Tab。
struct NativeRootView: View {
    var body: some View {
        TabView {
            Tab("行情", systemImage: "chart.line.uptrend.xyaxis") { MarketView() }
            Tab("工作", systemImage: "briefcase") {
                PlaceholderView(title: "工作", icon: "briefcase",
                                text: "安排 / 专注 / 班表二期原生落地，现版在 Web 壳完整保留")
            }
            Tab("新闻", systemImage: "newspaper") { NewsView() }
            Tab("待机", systemImage: "moon.zzz") {
                PlaceholderView(title: "待机", icon: "moon.zzz",
                                text: "待机六页四期原生落地，低耗电策略保留")
            }
        }
        .tint(DS.accent)
    }
}

struct PlaceholderView: View {
    @Environment(\.colorScheme) private var scheme
    let title: String
    let icon: String
    let text: String
    var body: some View {
        NavigationStack {
            ContentUnavailableView(title, systemImage: icon, description: Text(text))
                .background(DS.background(scheme))
                .navigationTitle(title)
        }
    }
}
