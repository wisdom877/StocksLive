import SwiftUI
import UIKit

/// 迁移期的兜底：未原生的页面继续跑在同一个 WKWebView 里。
struct LegacyWebView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebViewController {
        let vc = WebViewController()
        AlarmRouter.shared.web = vc
        return vc
    }

    func updateUIViewController(_ uiViewController: WebViewController, context: Context) {}
}
