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

            LegacyWebView()
                .ignoresSafeArea()
                .tabItem { Label("网页", systemImage: "globe") }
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
