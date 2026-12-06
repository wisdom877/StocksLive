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
                        Text(auth.me?.username ?? "当前账号")
                        Spacer()
                        Text(auth.isOwner ? "主人" : "本账号")
                            .foregroundStyle(.secondary)
                            .font(.system(size: 13))
                    }
                    if auth.isOwner {
                        NavigationLink {
                            AccountsView()
                        } label: {
                            HStack {
                                Text("账号管理")
                                Spacer()
                                Text("成员 · 页面权限 · 删除")
                                    .foregroundStyle(.secondary)
                                    .font(.system(size: 12))
                            }
                        }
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
            .task { await auth.loadMe() }
        }
    }

    private func row(_ k: String, _ v: String) -> some View {
        HStack {
            Text(k)
            Spacer()
            Text(v).foregroundStyle(.secondary).font(.system(size: 13, design: .monospaced))
        }
    }
}
