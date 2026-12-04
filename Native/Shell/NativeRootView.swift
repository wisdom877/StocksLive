import SwiftUI

struct NativeRootView: View {
    @StateObject private var auth = AuthStore()
    @StateObject private var app = AppState()
    @AppStorage("ui.glass") private var glassRaw = "standard"
    @AppStorage("ui.theme") private var themeRaw = "system"

    var body: some View {
        Group {
            if auth.isLoggedIn {
                TabView(selection: $app.tab) {
                    MarketView()
                        .tabItem { Label(MainTab.market.title, systemImage: MainTab.market.icon) }
                        .tag(MainTab.market)

                    WorkView()
                        .tabItem { Label(MainTab.work.title, systemImage: MainTab.work.icon) }
                        .tag(MainTab.work)

                    NewsView()
                        .tabItem { Label(MainTab.news.title, systemImage: MainTab.news.icon) }
                        .tag(MainTab.news)
                }
                // 系统 TabView：iOS 26 自动是 Liquid Glass 底栏，18 是系统半透明底栏，这版不自己画。
                .tint(.primary)
            } else {
                LoginView()
            }
        }
        .background(AppBackground())
        .environmentObject(auth)
        .environmentObject(app)
        .preferredColorScheme(colorScheme)
        .fullScreenCover(isPresented: $app.standby) {
            StandbyView().environmentObject(auth)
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
}

enum NativeHost {
    static func make() -> UIViewController {
        let host = UIHostingController(rootView: NativeRootView())
        host.view.backgroundColor = .systemBackground
        return host
    }
}
