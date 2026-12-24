import AppIntents
import Foundation

/// F5 专注模式联动：系统「设置 → 专注模式 → 某个模式 → App 过滤条件」里
/// 选 StocksLive 后可配置。专注模式开启/关闭时系统回调 perform()。
///
/// 行为：把参数写进 UserDefaults "focus.autoStandby"；
/// autoStandby 为真时再走与 F3 相同的双通道（flag + 通知）请求进待机。
/// 注意：专注模式关闭时系统也会调用 perform（参数回到用户给该模式设的值，
/// 无过滤的模式不会调用），所以这里只在 autoStandby=true 时动作，不做退出待机。
struct StandbyFocusFilterIntent: SetFocusFilterIntent {
    static var title: LocalizedStringResource = "待机联动"
    static var description = IntentDescription("这个专注模式开启时，是否自动进入待机页。")

    @Parameter(title: "自动进待机", default: false)
    var autoStandby: Bool

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(
            title: autoStandby ? LocalizedStringResource("自动进待机") : LocalizedStringResource("不自动进待机"),
            subtitle: "专注模式开启时"
        )
    }

    func perform() async throws -> some IntentResult {
        UserDefaults.standard.set(autoStandby, forKey: "focus.autoStandby")
        if autoStandby {
            IntentBridge.requestStandby()
        }
        return .result()
    }
}
