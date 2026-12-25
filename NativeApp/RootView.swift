import SwiftUI

/// 纯原生根视图（完整版）：行情/工作/新闻/笔记/待机 + 搜索，iOS 26 Liquid Glass。
/// 设计与功能完全保留现版；Web 壳保留在设置中可切回。
struct NativeRootView: View {
    var body: some View {
        TabView {
            Tab("行情", systemImage: "chart.line.uptrend.xyaxis") { MarketView() }
            Tab("工作", systemImage: "briefcase") { WorkView() }
            Tab("新闻", systemImage: "newspaper") { NewsView() }
            Tab("笔记", systemImage: "note.text") { NotesView() }
            Tab("待机", systemImage: "moon.zzz") { StandbyView() }
            Tab("搜索", systemImage: "magnifyingglass", role: .search) { SearchView() }
        }
        .tint(DS.accent)
    }
}
