import SwiftUI

enum MainTab: String, CaseIterable, Identifiable {
    case market, work, select, notes, me
    var id: String { rawValue }

    var title: String {
        switch self {
        case .market: return "行情"
        case .work: return "工作台"
        case .select: return "选股"
        case .notes: return "笔记"
        case .me: return "我的"
        }
    }

    var icon: String {
        switch self {
        case .market: return "chart.line.uptrend.xyaxis"
        case .work: return "checklist"
        case .select: return "sparkle.magnifyingglass"
        case .notes: return "note.text"
        case .me: return "person.crop.circle"
        }
    }
}

@MainActor
final class AppState: ObservableObject {
    @Published var tab: MainTab = .market
    @Published var standby = false
}
