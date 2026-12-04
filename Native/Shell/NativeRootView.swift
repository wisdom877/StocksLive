import SwiftUI

struct NativeRootView: View {
    @StateObject private var auth = AuthStore()
    @StateObject private var app = AppState()
    @AppStorage("ui.glass") private var glassRaw = "standard"
    @AppStorage("ui.theme") private var themeRaw = "system"

    var body: some View {
        Group {
            if auth.isLoggedIn {
                if UIDevice.current.userInterfaceIdiom == .pad {
                    TabView(selection: $app.tab) {
                        Tab(MainTab.market.title, systemImage: MainTab.market.icon, value: MainTab.market) { MarketView() }
                        Tab(MainTab.work.title, systemImage: MainTab.work.icon, value: MainTab.work) { WorkView() }
                        Tab(MainTab.news.title, systemImage: MainTab.news.icon, value: MainTab.news) { NewsView() }
                    }
                    // iPadOS uses the system floating tab bar and adaptable sidebar.
                    .tabViewStyle(.sidebarAdaptable)
                    .tint(.primary)
                } else {
                    TabView(selection: $app.tab) {
                        Tab(MainTab.market.title, systemImage: MainTab.market.icon, value: MainTab.market) { MarketView() }
                        Tab(MainTab.work.title, systemImage: MainTab.work.icon, value: MainTab.work) { WorkView() }
                        Tab(MainTab.news.title, systemImage: MainTab.news.icon, value: MainTab.news) { NewsView() }
                    }
                    // 系统 TabView：iOS 26 自动是 Liquid Glass 底栏，18 是系统半透明底栏。
                    .tint(.primary)
                }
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
