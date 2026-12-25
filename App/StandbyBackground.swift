import BackgroundTasks
import Foundation

/// 待机保活替代方案（O7）：默认不再靠「静音音频循环」把进程吊在后台。
///
/// 为什么换掉：静音保活要常驻 audio 后台模式 + 一直解码播放，耗电、占音频会话，
/// 还容易被系统/审核当成滥用。待机真正需要的其实只有两件事，都不需要进程活着：
///   1. 到点提醒 —— syncAlarms 已把提醒排进 UNUserNotificationCenter（本地通知），
///      进程被杀、锁屏都照样响，这是兜底主力；
///   2. 偶尔醒来刷新状态 —— 交给 BGTaskScheduler 的 BGAppRefreshTask，
///      系统择机给一个短窗口（通常间隔 ≥15 分钟，不保证准时），
///      只够做轻量刷新，绝不能拿它当到点响铃的定时器。
///
/// 回退开关：UserDefaults "standby.keepAliveAudio"（默认关）。打开后恢复旧行为
/// （进后台播静音循环保活），给「本地通知不够用、必须让网页定时器跑」的场景兜底。
///
/// ⚠️ 集成方需补（本文件不改 Info.plist / AppDelegate）：
///   - Info.plist 加 BGTaskSchedulerPermittedIdentifiers = ["top.wisdomhqq.stocks.standby-refresh"]，
///     并给 UIBackgroundModes 加 "fetch"；没声明就 register 会直接崩，所以下面先查 plist 再注册；
///   - registerIfPossible() 最好在 AppDelegate 的 didFinishLaunching 返回前调用
///     （系统要求 handler 在启动结束前注册完）；现在 WebViewController.viewDidLoad 里也会调，
///     若集成方已在 AppDelegate 调过，这里是无操作。
final class StandbyBackground {
    static let shared = StandbyBackground()

    static let refreshIdentifier = "top.wisdomhqq.stocks.standby-refresh"
    static let keepAliveAudioKey = "standby.keepAliveAudio"

    /// 旧静音保活是否启用（默认关）。WebViewController.syncStandbyPlayer 据此决定
    /// 进后台是播静音循环，还是只排 BG 刷新任务 + 靠本地通知兜底。
    static var keepAliveAudioEnabled: Bool {
        UserDefaults.standard.bool(forKey: keepAliveAudioKey)
    }

    private var registered = false

    private init() {}

    /// 注册刷新任务 handler。未在 Info.plist 声明 identifier 时直接跳过（不崩），
    /// 此时 scheduleRefresh() 也是无操作，待机退化为纯本地通知兜底。
    func registerIfPossible() {
        guard !registered else { return }
        let permitted = Bundle.main.object(forInfoDictionaryKey: "BGTaskSchedulerPermittedIdentifiers") as? [String] ?? []
        guard permitted.contains(Self.refreshIdentifier) else {
            NSLog("StandbyBackground: Info.plist 未声明 %@，跳过 BGTask 注册（本地通知兜底仍在）",
                  Self.refreshIdentifier)
            return
        }
        registered = BGTaskScheduler.shared.register(
            forTaskWithIdentifier: Self.refreshIdentifier, using: nil
        ) { [weak self] task in
            self?.handle(task)
        }
    }

    /// 排下一次刷新（最早 15 分钟后，实际时机由系统决定）。
    /// 待机开启 / 进后台时调用；重复调用会替换上一条未执行的请求。
    func scheduleRefresh() {
        registerIfPossible()
        guard registered else { return }
        let request = BGAppRefreshTaskRequest(identifier: Self.refreshIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            // 系统限流 / 后台刷新被关等都会走到这里；不重试，本地通知兜底不受影响。
            NSLog("StandbyBackground: BG 刷新任务提交失败 %@", error.localizedDescription)
        }
    }

    /// 待机关闭时撤掉未执行的刷新请求。
    func cancelRefresh() {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.refreshIdentifier)
    }

    private func handle(_ task: BGTask) {
        // 先把下一次排上，再做事：窗口随时可能被系统收回，链不能断在这里。
        scheduleRefresh()
        task.expirationHandler = {
            task.setTaskCompleted(success: false)
        }
        // 这里只做轻量收尾：到点提醒已由本地通知负责，不需要在这个窗口里
        // 拉起 WebView 或跑网页定时器。将来若要刷新健康快照等原生状态，加在这里，
        // 并在完成后 setTaskCompleted(success: true)。
        task.expirationHandler = nil
        task.setTaskCompleted(success: true)
    }
}
