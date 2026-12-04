import SwiftUI

struct NativeRootView: View {
    @StateObject private var auth = AuthStore()
    @StateObject private var app = AppState()
    @AppStorage("ui.glass") private var glassRaw = "standard"
    @AppStorage("ui.theme") private var themeRaw = "system"

    private var glass: GlassLevel { GlassLevel(rawValue: glassRaw) ?? .standard }

    var body: some View {
        ZStack {
            AppBackground()

            if auth.isLoggedIn {
                ZStack(alignment: .bottom) {
                    content
                    tabBar
                }
            } else {
                LoginView()
            }
        }
        .environmentObject(auth)
        .environmentObject(app)
        .preferredColorScheme(colorScheme)
        .fullScreenCover(isPresented: $app.standby) {
            StandbyView()
                .environmentObject(auth)
        }
        .onReceive(NotificationCenter.default.publisher(for: AlarmRouter.alarmNote)) { _ in
            app.standby = false
            app.tab = .work
        }
    }

    private var colorScheme: ColorScheme? {
        switch themeRaw {
        case "light": return .light
        case "dark": return .dark
        default: return nil
        }
    }

    @ViewBuilder private var content: some View {
        switch app.tab {
        case .market: MarketView()
        case .work: WorkView()
        case .select: SelectView()
        case .notes: NotesView()
        case .me: SettingsView()
        }
    }

    private var tabBar: some View {
        HStack(spacing: 4) {
            ForEach(MainTab.allCases) { t in
                Button {
                    if app.tab != t { Haptic.select() }
                    withAnimation(.snappy(duration: 0.22)) { app.tab = t }
                } label: {
                    VStack(spacing: 3) {
                        Image(systemName: t.icon)
                            .font(.system(size: 19, weight: app.tab == t ? .semibold : .regular))
                        Text(t.title)
                            .font(.system(size: 10, weight: .medium))
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 50)
                    .foregroundStyle(app.tab == t ? Color.primary : Color.secondary)
                    .background {
                        if app.tab == t {
                            Capsule(style: .continuous)
                                .fill(glass.material)
                                .overlay(Capsule().strokeBorder(Color.white.opacity(0.35), lineWidth: 0.8))
                        }
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(6)
        .glassCapsule(glass)
        .padding(.horizontal, 20)
        .padding(.bottom, 6)
    }
}

enum NativeHost {
    static func make() -> UIViewController {
        let host = UIHostingController(rootView: NativeRootView())
        host.view.backgroundColor = .systemBackground
        return host
    }
}
