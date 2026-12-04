import SwiftUI

struct NativeRootView: View {
    @StateObject private var auth = AuthStore()

    var body: some View {
        TabView {
            Group {
                if auth.isLoggedIn {
                    MarketView()
                } else {
                    LoginView()
                }
            }
            .environmentObject(auth)
            .tabItem { Label("行情", systemImage: "chart.line.uptrend.xyaxis") }

            WorkView()
                .environmentObject(auth)
                .tabItem { Label("工作台", systemImage: "checklist") }

            LegacyWebView()
                .ignoresSafeArea()
                .tabItem { Label("网页", systemImage: "globe") }

            SettingsView()
                .environmentObject(auth)
                .tabItem { Label("我的", systemImage: "person.crop.circle") }
        }
    }
}

enum NativeHost {
    static func make() -> UIViewController {
        let host = UIHostingController(rootView: NativeRootView())
        host.view.backgroundColor = UIColor.systemBackground
        return host
    }
}
