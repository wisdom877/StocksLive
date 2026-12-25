import SwiftUI

/// 设计令牌：完全保留现版中性灰玻璃设计（浅 #f5f5f7 / 深纯黑、蓝只交互、红涨绿跌）。
enum DS {
    static let accent = Color(red: 0, green: 0.443, blue: 0.890) // #0071e3
    static let up = Color(red: 0.898, green: 0.196, blue: 0.176)
    static let down = Color(red: 0.071, green: 0.631, blue: 0.314)
    static let radius: CGFloat = 18
    static func background(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? .black : Color(red: 0.961, green: 0.961, blue: 0.969)
    }
    static func card(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(white: 0.11) : .white
    }
}

struct GlassCard<Content: View>: View {
    @Environment(\.colorScheme) private var scheme
    @ViewBuilder var content: Content
    var body: some View {
        content
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(DS.card(scheme), in: RoundedRectangle(cornerRadius: DS.radius))
    }
}

func pctText(_ pct: Double?) -> String {
    guard let pct else { return "—" }
    return String(format: "%+.2f%%", pct)
}
func pctColor(_ pct: Double?) -> Color {
    guard let pct, pct != 0 else { return .secondary }
    return pct > 0 ? DS.up : DS.down
}
