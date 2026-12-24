import SwiftUI

/// 玻璃四档。iOS 18 用 Material 打底，再用高光描边和内外阴影做出液态质感；
/// 观感口径与网页的 clear / standard / deep / solid 四档对齐。
enum GlassLevel: String, CaseIterable, Identifiable {
    case clear, standard, deep, solid
    var id: String { rawValue }

    var material: Material {
        switch self {
        case .clear: return .ultraThinMaterial
        case .standard: return .thinMaterial
        case .deep: return .regularMaterial
        case .solid: return .thickMaterial
        }
    }

    var title: String {
        switch self {
        case .clear: return "清透"
        case .standard: return "标准"
        case .deep: return "厚重"
        case .solid: return "实心"
        }
    }
}

enum Tokens {
    static let radius: CGFloat = 22
    static let pad: CGFloat = 16
    static let rowH: CGFloat = 56
    static let up = Color(red: 0.93, green: 0.29, blue: 0.31)
    static let down = Color(red: 0.14, green: 0.66, blue: 0.45)
    static let flat = Color.secondary
}

/// 液态玻璃容器：底材 + 顶部高光 + 边缘亮线 + 落影。
struct LiquidGlass<S: InsettableShape>: ViewModifier {
    var shape: S
    var level: GlassLevel

    func body(content: Content) -> some View {
        content
            .background {
                shape.fill(level.material)
                    .overlay {
                        shape.fill(
                            LinearGradient(
                                colors: [Color.white.opacity(0.16), Color.white.opacity(0.02), Color.black.opacity(0.04)],
                                startPoint: .topLeading, endPoint: .bottomTrailing
                            )
                        )
                    }
            }
            .overlay {
                shape.strokeBorder(
                    LinearGradient(
                        colors: [Color.white.opacity(0.55), Color.white.opacity(0.06)],
                        startPoint: .topLeading, endPoint: .bottomTrailing
                    ),
                    lineWidth: 0.9
                )
            }
            .shadow(color: Color.black.opacity(0.10), radius: 18, x: 0, y: 10)
    }
}

extension View {
    /// 系统原生 Liquid Glass（iOS 26 起）；旧系统回落到自绘玻璃。
    /// 用编译器版本闸门，Xcode 16 及以下不会去引用不存在的符号。
    @ViewBuilder
    func glassSurface<S: InsettableShape>(_ shape: S, level: GlassLevel = .standard) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular, in: shape)
        } else {
            self.modifier(LiquidGlass(shape: shape, level: level))
        }
        #else
        self.modifier(LiquidGlass(shape: shape, level: level))
        #endif
    }

    func glassCard(_ level: GlassLevel = .standard, corner: CGFloat = Tokens.radius) -> some View {
        glassSurface(RoundedRectangle(cornerRadius: corner, style: .continuous), level: level)
    }

    func glassCapsule(_ level: GlassLevel = .standard) -> some View {
        modifier(LiquidGlass(shape: Capsule(style: .continuous), level: level))
    }
}

/// 背景（D2）：中性灰玻璃，不再用蓝/青彩色光晕——与网页纯玻璃加载动画、
/// 苹果官网中性色口径统一。浅色 #f5f5f7、深色纯黑，只留一层极淡的灰阶明暗。
struct AppBackground: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        ZStack {
            scheme == .dark
                ? Color.black
                : Color(red: 0.961, green: 0.961, blue: 0.969)   // #f5f5f7
            GeometryReader { geo in
                Circle()
                    .fill(Color.white.opacity(scheme == .dark ? 0.05 : 0.55))
                    .frame(width: geo.size.width * 1.1)
                    .blur(radius: 120)
                    .offset(x: -geo.size.width * 0.35, y: -geo.size.height * 0.30)
                Circle()
                    .fill(Color.gray.opacity(scheme == .dark ? 0.06 : 0.10))
                    .frame(width: geo.size.width * 0.9)
                    .blur(radius: 120)
                    .offset(x: geo.size.width * 0.45, y: geo.size.height * 0.25)
            }
        }
        .ignoresSafeArea()
    }
}

enum Haptic {
    static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    static func select() { UISelectionFeedbackGenerator().selectionChanged() }
    static func done() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    static func rigid() { UIImpactFeedbackGenerator(style: .rigid).impactOccurred() }
}
