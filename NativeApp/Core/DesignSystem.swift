import SwiftUI
// 一比一复刻 Web style.css 令牌：bg #f5f5f7/#000 card #fff/#1c1c1e text #1d1d1f/#f5f5f7
// muted #86868b/#98989d up #e5322d down #12a150 radius16 正文15
enum DS {
    static let accent = Color(red:0,green:0.443,blue:0.890)
    static let up = Color(red:0.898,green:0.196,blue:0.176)
    static let down = Color(red:0.071,green:0.631,blue:0.314)
    static let radius: CGFloat = 16
    static func background(_ s: ColorScheme) -> Color { s == .dark ? .black : Color(red:0.961,green:0.961,blue:0.969) }
    static func card(_ s: ColorScheme) -> Color { s == .dark ? Color(red:0.110,green:0.110,blue:0.118) : .white }
    static func text(_ s: ColorScheme) -> Color { s == .dark ? Color(red:0.961,green:0.961,blue:0.969) : Color(red:0.114,green:0.114,blue:0.122) }
    static func muted(_ s: ColorScheme) -> Color { s == .dark ? Color(red:0.596,green:0.596,blue:0.616) : Color(red:0.525,green:0.525,blue:0.545) }
}
struct GlassCard<Content: View>: View {
    @Environment(\.colorScheme) private var scheme
    var padding: CGFloat = 16
    @ViewBuilder var content: Content
    var body: some View {
        content.padding(padding).frame(maxWidth:.infinity,alignment:.leading)
            .background(DS.card(scheme), in: RoundedRectangle(cornerRadius: DS.radius))
            .shadow(color:.black.opacity(scheme == .dark ? 0.4 : 0.05), radius:12, y:4)
    }
}
// Web .seg：玻璃轨 radius12 padding3，按钮14px padding8，选中 card底 600
struct WebSeg: View {
    @Environment(\.colorScheme) private var scheme
    let items: [String]; @Binding var sel: Int
    var body: some View {
        HStack(spacing:0) {
            ForEach(Array(items.enumerated()), id:\.offset) { i,t in
                Button(t) { withAnimation(.snappy(duration:0.2)) { sel=i } }
                    .font(.system(size:14, weight: sel==i ? .semibold : .regular))
                    .foregroundStyle(DS.text(scheme))
                    .frame(maxWidth:.infinity).padding(.vertical,8)
                    .background(sel==i ? DS.card(scheme) : .clear, in: RoundedRectangle(cornerRadius:8))
                    .shadow(color:.black.opacity(sel==i ? 0.08 : 0), radius:2, y:1)
            }
        }.padding(3).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius:12))
         .overlay(RoundedRectangle(cornerRadius:12).stroke(.white.opacity(scheme == .dark ? 0.14 : 0.55), lineWidth:0.5))
         .padding(.horizontal,4)
    }
}
func pctText(_ pct: Double?) -> String { guard let pct else { return "—" }; return String(format:"%+.2f%%",pct) }
func pctColor(_ pct: Double?) -> Color { guard let pct, pct != 0 else { return .secondary }; return pct > 0 ? DS.up : DS.down }
