import Foundation
import WebKit

/// 桥接就绪队列（O6）：网页还没加载完时，健康 / 蓝牙心率 / 音乐 / 电量等
/// evaluateJavaScript 打过去只会落空（`window.sbX && ...` 直接短路，数据就丢了）。
/// 这里把「最新状态类」推送先攒着，WebViewController 在 didFinish 调 markReady()
/// 后一次性 flush；同 key 只留最新一条（心率、电量、音乐进度都是状态量，
/// 旧值没有补发价值），所以排队期间不会堆积。
///
/// 注意：alarm 送达不走这里——它有自己的确认 + 重试逻辑（pushPendingAlarm），
/// 需要网页回 true 才算送达，和这里的「发了就忘」语义不同。
final class BridgeQueue {
    static let shared = BridgeQueue()

    /// 未就绪时最多攒多少个不同 key；超了丢最旧的 key，防某个失控的
    /// 调用方用随机 key 把队列撑爆。正常 key 总数在十几个以内。
    private static let maxPendingKeys = 64

    private weak var webView: WKWebView?
    private var ready = false
    /// key -> 最新一条 JS；order 记录 key 首次入队顺序，flush 时按此顺序发，
    /// 保证「状态先到、快照后到」这类先后关系不被字典序打乱。
    private var pending: [String: String] = [:]
    private var order: [String] = []

    private init() {}

    /// 绑定 WebView。同一实例重复 attach 是无操作（各 Bridge 的 attach 都会转发到这里）；
    /// 换了新实例则回到未就绪，等新页面 didFinish 再 flush。
    func attach(_ webView: WKWebView) {
        onMain {
            guard self.webView !== webView else { return }
            self.webView = webView
            self.ready = false
        }
    }

    /// 入队一条 JS。同 key 覆盖旧值（只留最新）；已就绪则立即执行，不排队，
    /// 实时通道（心率 1Hz、音乐进度 1s）不受影响。
    func enqueue(js: String, key: String) {
        onMain {
            if self.ready, let webView = self.webView {
                webView.evaluateJavaScript(js, completionHandler: nil)
                return
            }
            if self.pending[key] == nil {
                if self.order.count >= Self.maxPendingKeys, let oldest = self.order.first {
                    self.order.removeFirst()
                    self.pending[oldest] = nil
                }
                self.order.append(key)
            }
            self.pending[key] = js
        }
    }

    /// 页面加载完成（didFinish）：把攒下的最新状态按入队顺序一次性补发。
    func markReady() {
        onMain {
            self.ready = true
            guard let webView = self.webView, !self.order.isEmpty else {
                self.pending.removeAll()
                self.order.removeAll()
                return
            }
            let queued = self.order.compactMap { self.pending[$0] }
            self.pending.removeAll()
            self.order.removeAll()
            for js in queued {
                webView.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    /// 开始（重）加载新页面时调用：加载期间的推送重新排队，
    /// 等下一次 didFinish 再 flush，避免打进正在卸载的旧页面里丢失。
    func markNotReady() {
        onMain { self.ready = false }
    }

    /// 所有状态只在主线程碰；已在主线程就同步执行，保住调用方的先后顺序。
    private func onMain(_ work: @escaping () -> Void) {
        if Thread.isMainThread {
            work()
        } else {
            DispatchQueue.main.async(execute: work)
        }
    }
}
