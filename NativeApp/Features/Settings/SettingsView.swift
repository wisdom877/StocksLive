import SwiftUI

/// 设置：配对状态、原生/Web 切换、外观、关于。
struct SettingsView: View {
    @AppStorage("native.enabled") private var nativeEnabled = false
    @AppStorage("appearance") private var appearance = 0
    @State private var pairCode = ""
    @State private var message: String?
    var body: some View {
        NavigationStack {
            Form {
                Section("账号与配对") {
                    LabeledContent("设备令牌",
                        value: WidgetWorkAPI.sharedToken() == nil ? "未配对" : "已配对")
                    HStack {
                        TextField("配对码", text: $pairCode)
                            .textInputAutocapitalization(.characters)
                        Button("配对") { Task { await redeem() } }
                            .disabled(pairCode.isEmpty)
                    }
                    if let message { Text(message).font(.caption).foregroundStyle(.secondary) }
                }
                Section("界面") {
                    Toggle("纯原生界面（重启生效）", isOn: $nativeEnabled)
                    Picker("外观", selection: $appearance) {
                        Text("跟随系统").tag(0); Text("浅色").tag(1); Text("深色").tag(2)
                    }
                }
                Section("关于") {
                    LabeledContent("版本", value: "0.0.11")
                    LabeledContent("最低系统", value: "iOS 26")
                    Text("设计与功能与现版完全保留：行情/工作/新闻/笔记/待机/小组件。")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }.navigationTitle("设置")
        }
    }
    private func redeem() async {
        if let token = await WidgetWorkAPI.redeem(code: pairCode, deviceName: "iPhone 原生") {
            WidgetWorkAPI.storeSharedToken(token)
            message = "配对成功"; pairCode = ""
        } else { message = "配对失败，检查配对码是否过期" }
    }
}
