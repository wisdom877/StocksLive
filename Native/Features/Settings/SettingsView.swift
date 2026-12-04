import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var auth: AuthStore

    private var version: String {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "—"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "—"
        return "\(v) (\(b))"
    }

    var body: some View {
        NavigationStack {
            List {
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
                    row("内核", "SwiftUI · iOS 18+")
                    row("未原生页面", "「网页」页内 WKWebView")
                }

                Section {
                    Text("原生改造按 P0–P6 分期，当前已完成 P0 地基与行情主链、详情图表、工作台读取与勾选；待机与选股仍在网页页。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("我的")
        }
    }

    private func row(_ k: String, _ v: String) -> some View {
        HStack {
            Text(k)
            Spacer()
            Text(v).foregroundStyle(.secondary).font(.system(size: 14, design: .monospaced))
        }
    }
}
