import SwiftUI

/// 底栏只有三格，和网页底栏一致：行情 / 工作 / 新闻。
enum MainTab: String, CaseIterable, Identifiable {
    case market, work, news
    var id: String { rawValue }

    var title: String {
        switch self {
        case .market: return "行情"
        case .work: return "工作"
        case .news: return "新闻"
        }
    }

    var icon: String {
        switch self {
        case .market: return "chart.line.uptrend.xyaxis"
        case .work: return "rectangle.and.pencil.and.ellipsis"
        case .news: return "newspaper"
        }
    }
}

@MainActor
final class AppState: ObservableObject {
    @Published var tab: MainTab = .market
    @Published var standby = false
}
