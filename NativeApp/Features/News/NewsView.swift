import SwiftUI

/// 新闻页一期骨架：总结/资讯分段保留现版信息架构，数据接口二期前核对
/// /digest 字段后接入；一期先落布局与空状态，不造假数据。
struct NewsView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var segment = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                Picker("新闻", selection: $segment) {
                    Text("总结").tag(0)
                    Text("资讯").tag(1)
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)

                ContentUnavailableView(
                    segment == 0 ? "今日总结" : "资讯流",
                    systemImage: "newspaper",
                    description: Text("原生新闻数据接入中，现版功能在 Web 壳完整保留"))
                Spacer()
            }
            .padding(.top, 12)
            .background(DS.background(scheme))
            .navigationTitle("新闻")
        }
    }
}
