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
                    NavigationSplitView {
                        List {
                            ForEach(MainTab.allCases) { tab in
                                Button {
                                    app.tab = tab
                                } label: {
                                    Label(tab.title, systemImage: tab.icon)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .listRowBackground {
                                    if app.tab == tab {
                                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            .fill(.primary.opacity(0.08))
                                    }
                                }
                            }
                        }
                        .listStyle(.sidebar)
                        .navigationTitle("黄杨工作台")
                        .navigationSplitViewColumnWidth(min: 210, ideal: 250)
                    } detail: {
                        selectedPage
                    }
                    .navigationSplitViewStyle(.balanced)
                } else {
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

    @ViewBuilder
    private var selectedPage: some View {
        switch app.tab {
        case .market: MarketView()
        case .work: WorkView()
        case .news: NewsView()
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
