import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var auth: AuthStore
    @AppStorage("ui.glass") private var glassRaw = "standard"
    @AppStorage("ui.theme") private var themeRaw = "system"

    private var version: String {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "—"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "—"
        return "\(v) (\(b))"
    }

    var body: some View {
        NavigationStack {
            List {
                Section("外观") {
                    Picker("玻璃", selection: $glassRaw) {
                        ForEach(GlassLevel.allCases) { g in
                            Text(g.title).tag(g.rawValue)
                        }
                    }
                    .pickerStyle(.segmented)

                    Picker("主题", selection: $themeRaw) {
                        Text("跟随").tag("system")
                        Text("浅色").tag("light")
                        Text("深色").tag("dark")
                    }
                    .pickerStyle(.segmented)
                }

                Section("账号") {
                    HStack {
                        Text("登录状态")
                        Spacer()
                        Text(auth.isLoggedIn ? "已登录" : "未登录")
                            .foregroundStyle(auth.isLoggedIn ? Tokens.down : .secondary)
                    }
                    Button(role: .destructive) {
                        auth.logout()
                    } label: {
                        Text("退出登录")
                    }
                    .disabled(!auth.isLoggedIn)
                }

                Section("服务") {
                    row("接口地址", "api.wisdomhqq.top/stocks")
                    row("数据通道", "REST · Bearer")
                    row("刷新节奏", "盘中 15 秒 / 分时 3 秒")
                }

                Section("关于") {
                    row("版本", version)
                    row("渲染", "SwiftUI · 全原生")
                    row("系统要求", "iOS 18.0 起")
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("我的")
        }
        .safeAreaInset(edge: .bottom) { Color.clear.frame(height: 78) }
    }

    private func row(_ k: String, _ v: String) -> some View {
        HStack {
            Text(k)
            Spacer()
            Text(v).foregroundStyle(.secondary).font(.system(size: 13, design: .monospaced))
        }
    }
}
