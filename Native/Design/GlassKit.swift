import SwiftUI

/// 玻璃四档：clear / standard / deep / solid。
/// iOS 18 用 Material 逼近；iOS 26 起系统提供 Liquid Glass，这里留了分支位。
enum GlassLevel: String, CaseIterable {
    case clear, standard, deep, solid

    var material: Material {
        switch self {
        case .clear: return .ultraThinMaterial
        case .standard: return .thinMaterial
        case .deep: return .regularMaterial
        case .solid: return .thickMaterial
        }
    }
}

enum Tokens {
    static let radius: CGFloat = 18
    static let pad: CGFloat = 16
    static let rowH: CGFloat = 56
    static let up = Color(red: 0.91, green: 0.26, blue: 0.28)
    static let down = Color(red: 0.13, green: 0.62, blue: 0.42)
    static let flat = Color.secondary
}

struct GlassCard: ViewModifier {
    var level: GlassLevel = .standard
    func body(content: Content) -> some View {
        content
            .background(level.material, in: RoundedRectangle(cornerRadius: Tokens.radius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Tokens.radius, style: .continuous)
                    .strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5)
            )
    }
}

extension View {
    func glassCard(_ level: GlassLevel = .standard) -> some View {
        modifier(GlassCard(level: level))
    }
}

/// 触感分级：轻点 / 选中 / 完成，三档足够覆盖列表与按钮。
enum Haptic {
    static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func select() { UISelectionFeedbackGenerator().selectionChanged() }
    static func done() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
}
