import UIKit
import WebKit
import Network
import ActivityKit
import UserNotifications
import AVFoundation
import AudioToolbox

final class WebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, AVAudioPlayerDelegate {
    /// 站点自己的域名：只有这些留在壳里，其余 http(s) 链接一律交给系统 Safari，否则跳出去就回不来
    private let ownHosts: Set<String> = ["api.wisdomhqq.top", "106.53.132.252"]

    private func isOwn(_ url: URL?) -> Bool {
        guard let url = url, let host = url.host?.lowercased() else { return false }
        return ownHosts.contains(host)
    }

    /// 用系统浏览器打开外链
    private func openExternal(_ url: URL?) {
        guard let url = url, let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return }
        DispatchQueue.main.async { UIApplication.shared.open(url, options: [:], completionHandler: nil) }
    }

    private var webView: WKWebView!
    // 优先走有证书的域名（HTTPS），证书有效，不会被 ATS 拦、也不吃运营商对 80 端口的限制
    private let homeURL = URL(string: "https://api.wisdomhqq.top/stocks/")!
    private let fallbackURL = URL(string: "http://106.53.132.252/stocks/")!
    private var triedFallback = false
    private var autoRetry = 0
    /// O5：冷启动首帧是否用了缓存策略、didFinish 后是否还欠一次静默刷新拿新版
    private var didColdLoad = false
    private var cacheFirstFramePending = false
    private var retryTask: DispatchWorkItem?
    private var pendingAlarmID: String?
    private var alarmRetry: DispatchWorkItem?
    private var alarmAttempt = 0
    /// 小组件深链（stockslive://ai / stockslive://work?tab=…）：页面没就绪先存着，
    /// didFinish 后执行，和提醒 id 同一套 pending + 重试打法
    private var pendingDeepLink: DeepLink?
    private var deepLinkRetry: DispatchWorkItem?
    private var deepLinkAttempt = 0
    private var deepLinkAt: Date?
    private var failedURL = URL(string: "https://api.wisdomhqq.top/stocks/")!
    /// 网络状态监视：断网时给一句人话，网络恢复立刻把页面拉回来（原来只有一张报错卡，用户得自己点重试）
    private let netMonitor = NWPathMonitor()
    private var netUp = true
    /// 键盘避让：键盘占了多高（0 = 收起来了）
    private var kbOverlap: CGFloat = 0

    /// 站点里的 dndLockSync() 只认 window.Capacitor.Plugins.DndLive；
    /// 这里在文档开始前塞一个同名 shim，把调用转成 WK 消息，网页代码一行不用改。
    private static let bridgeJS: String = """
    (function () {
      if (!window.webkit || !window.webkit.messageHandlers || !window.webkit.messageHandlers.dndLive) return;
      // 告诉网页这一版壳支持哪些能力，网页据此决定怎么响应铃，老壳自动降级
      window.wkNativeCap = { ring: 1, vibe: 1, haptic: 1, dim: 1 };
      // 待机闲置降亮：on=true 降到约原亮度的 6%（下限 0.03），on=false 恢复进入前的亮度
      window.wkBrightness = function (on) {
        try {
          window.webkit.messageHandlers.wkNative.postMessage({ cmd: "screenDim", on: !!on });
          return true;
        } catch (e) { return false; }
      };
      // 长按进度的分级触感：style = light / medium / heavy / final，intensity = 0...1
      window.wkHaptic = function (style, intensity) {
        try {
          window.webkit.messageHandlers.wkNative.postMessage({
            cmd: "haptic",
            style: String(style || ""),
            intensity: Number(intensity) || 0
          });
          return true;
        } catch (e) { return false; }
      };
      window.Capacitor = window.Capacitor || {};
      window.Capacitor.Plugins = window.Capacitor.Plugins || {};
      if (!navigator.vibrate) {
        navigator.vibrate = function () {
          try { window.webkit.messageHandlers.wkNative.postMessage({ cmd: "vibe" }); } catch (e) {}
          return true;
        };
      }
      window.Capacitor.Plugins.DndLive = {
        start: function (o) {
          try { window.webkit.messageHandlers.dndLive.postMessage(Object.assign({ cmd: "start" }, o || {})); } catch (e) {}
          return Promise.resolve({ id: "wk" });
        },
        update: function (o) {
          try { window.webkit.messageHandlers.dndLive.postMessage(Object.assign({ cmd: "update" }, o || {})); } catch (e) {}
        },
        end: function () {
          try { window.webkit.messageHandlers.dndLive.postMessage({ cmd: "end" }); } catch (e) {}
          return Promise.resolve();
        },
        isSupported: function () { return Promise.resolve({ supported: true }); }
      };
    })();
    """

    private static let layoutJS: String = ""

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        pushSafeArea()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
    }

    override func viewDidLoad() {
        // 启动时**不要**激活播放类会话：以前这里 .playback + .duckOthers + setActive(true)，
        // 一进 App 就把别的 App 的音乐压低且一直压着。平时用 ambient（不抢、不 duck），
        // 只有真要响铃的那一刻才临时切成 playback。
        idleAudioSession()

        NotificationCenter.default.addObserver(self, selector: #selector(enterBackground),
                                               name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(enterForeground),
                                               name: UIApplication.willEnterForegroundNotification, object: nil)
        // 系统是在「失活之后」才给窗口拍照留快照的。要盖住网页内容，就必须在 willResignActive
        // 这一刻把启动层落到屏幕上；等 didEnterBackground 再盖，快照已经是上一帧的持仓页了——
        // 回前台第一眼还是内容，随后才冒出 Wisdom，顺序正好倒过来。
        NotificationCenter.default.addObserver(self, selector: #selector(willResignActive),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let conf = WKWebViewConfiguration()
        conf.websiteDataStore = .default()          // cookie / localStorage 全部持久化，登录一次就够
        conf.mediaTypesRequiringUserActionForPlayback = []   // 到点自动响铃，不用先点一下页面
        conf.allowsInlineMediaPlayback = true
        conf.userContentController.add(self, name: "dndLive")
        conf.userContentController.add(self, name: "wkNative")
        conf.userContentController.addUserScript(
            WKUserScript(source: Self.bridgeJS + Self.layoutJS, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        conf.allowsInlineMediaPlayback = true

        webView = WKWebView(frame: view.bounds, configuration: conf)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = self
        webView.uiDelegate = self
        // 2026-11-29 性能：页面自带底色，不透明省掉整屏与原生背景的混合层
        webView.isOpaque = true
        webView.backgroundColor = .systemBackground
        webView.scrollView.backgroundColor = .systemBackground
        webView.underPageBackgroundColor = .systemBackground
        view.addSubview(webView)
        BridgeQueue.shared.attach(webView)   // O6：桥接推送先排队，didFinish 再 flush
        StandbyBackground.shared.registerIfPossible()   // O7：未声明 identifier 时内部跳过，不崩
        HealthBridge.shared.attach(webView)
        BleHeart.shared.attach(webView)   // 蓝牙心率：手表/心率带广播的标准心率服务
        MusicNow.shared.attach(webView)   // 正在播放：镜像系统「音乐」App（不碰 DRM）
        // 待机右上角要显示电量。网页没有任何电池 API，只能由壳读 UIDevice 再推下去。
        UIDevice.current.isBatteryMonitoringEnabled = true
        for name in [UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(pushBattery),
                                                   name: name, object: nil)
        }
        addBoot()
        startNetMonitor()
        startKeyboardAvoidance()
        NotificationCenter.default.addObserver(self, selector: #selector(onActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        load()
    }

    /// 电量百分比 + 是否在充电（batteryLevel 未知时是 -1，交给网页自己收起来）
    @objc private func pushBattery() {
        let d = UIDevice.current
        let lv = d.batteryLevel
        let chg: Int = (d.batteryState == .charging || d.batteryState == .full) ? 1 : 0
        let js = "window.sbBattery && window.sbBattery(\(lv), \(chg));"
        BridgeQueue.shared.enqueue(js: js, key: "battery")   // O6
    }

    @objc private func onActive() {
        if bootHeldForResume, !wentBackground {
            // 只被控制中心/通知栏/来电横幅打断，压根没进后台：立刻撤盖，不留一闪而过的 Wisdom
            bootHeldForResume = false
            webView?.isHidden = false
            boot?.dropInstant()
            boot = nil
        }
        wentBackground = false
        sendForeground()
        WidgetProvisioner.kick()   // 回前台顺手给小组件配对 / 刷缓存（内部节流）
        guard errorShown else { return }
        autoRetry = 0
        triedFallback = false
        errorShown = false
        boot?.hideFailure()
        addBoot()
        load()
    }

    private func load() {
        failedURL = triedFallback ? fallbackURL : homeURL
        BridgeQueue.shared.markNotReady()   // O6：加载期间的桥接推送排队，didFinish 后补发
        var request = URLRequest(url: failedURL)
        if !didColdLoad && !triedFallback {
            // O5 冷启动首帧：有缓存先用缓存把页面顶出来（不等网络），
            // 同时后台预热 homeURL；didFinish 后再静默刷新一次拿新版（见 didFinish）。
            // 只在进程内第一次 load 这么做：重试 / fallback / 自动重试一律走默认策略，
            // 免得断网重试时拿旧缓存冒充恢复、或和 fallback 逻辑互相打架。
            didColdLoad = true
            cacheFirstFramePending = true
            request.cachePolicy = .returnCacheDataElseLoad
            prewarmHome()
        }
        webView.load(request)
    }

    /// O5 后台预热：不阻塞首帧，只为提前建好连接、把首页 HTML 拉进 URLCache。
    /// 注意 URLSession 与 WKWebView 的缓存并不共享，这一步省的是 DNS/TLS/连接建立，
    /// 首帧本身靠上面 WK 自己的 .returnCacheDataElseLoad；结果不用，失败也无所谓。
    private func prewarmHome() {
        var request = URLRequest(url: homeURL)
        request.cachePolicy = .reloadRevalidatingCacheData
        request.timeoutInterval = 15
        URLSession.shared.dataTask(with: request) { _, _, _ in }.resume()
    }

    // MARK: - 载入状态（黑屏时能看见原因，不用连 Xcode）

    private var boot: BootSplashView?
    /// 失败态是否在显示：文案长在启动层里，不再另起卡片，所以只留一个标记
    private var errorShown = false

    /// 切后台时预置的启动层：回前台用来接住系统快照，避免"先看到网页内容、再出加载动画"。
    private var bootHeldForResume = false
    /// 这一轮失活有没有真的进到后台：只被控制中心/通知栏打断时，回前台要立刻撤盖，不留闪
    private var wentBackground = false

    private func addBoot() {
        // 已经盖着启动层就不再重建：重试/网络恢复时重播一遍淡入，看起来像"又启动了一次"。
        if let b = boot, b.superview != nil { return }
        boot?.removeFromSuperview()
        let b = BootSplashView(frame: view.bounds)
        b.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(b)
        NSLayoutConstraint.activate([
            b.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            b.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            b.topAnchor.constraint(equalTo: view.topAnchor),
            b.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        b.start()
        view.bringSubviewToFront(b)   // 原生浮层（键盘/工具条）后加过，封面必须压在最上面
        boot = b
    }

    /// 兜底卡片：只说人话。原来这里把 NSURLErrorDomain、错误码和明文 IP 整行摊在屏上，
    /// 真机断网时看到的就是一屏天书（“连接失败 NSURLErrorDomain -1009 … http://106.53.132.252/stocks/”）。
    /// 现在标题与说明都由人话给，原始错误只进 NSLog，屏幕上一个字符的机器信息都不露。
    private func showError(_ hint: String, title: String = "暂时连不上") {
        // 失败不另开一页：把话写进启动层（Wisdom 下面那段），观感是一次启动没收住，
        // 而不是"先闪白底、再弹一张卡"。以前这里 finish 启动层 + 浮卡，浅色下就是一屏白纸。
        addBoot()
        guard let b = boot else { return }
        errorShown = true
        b.showFailure(title: title, body: hint) { [weak self] in
            self?.retry()
        }
    }

    /// 网络类错误一律给“没网 / 连不上”两种人话；其余也落到一句可行动的话上
    private func errorHint(for error: NSError) -> String {
        switch error.code {
        case NSURLErrorNotConnectedToInternet,
             NSURLErrorNetworkConnectionLost,
             NSURLErrorCannotFindHost,
             NSURLErrorCannotConnectToHost,
             NSURLErrorTimedOut,
             NSURLErrorInternationalRoamingOff,
             NSURLErrorDataNotAllowed:
            return "当前没有网络连接。\n检查 Wi-Fi 或蜂窝网络，恢复后会自动重试。"
        default:
            return "暂时连不上服务器。\n网络正常时会自动重试，也可以点下面的「重试」。"
        }
    }

    /// 网络恢复就自动重载：断网期间用户不用一直守着这张卡
    private func startNetMonitor() {
        netMonitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let up = path.status == .satisfied
            let was = self.netUp
            self.netUp = up
            guard up, !was else { return }
            DispatchQueue.main.async {
                guard self.errorShown else { return }
                self.retry()
            }
        }
        netMonitor.start(queue: DispatchQueue(label: "stocks.net.monitor", qos: .utility))
    }

    // MARK: - 键盘避让
    // 网页里 AI 浮条是贴在屏幕最底的一层固定浮层，键盘一弹就把输入行压住。
    // WKWebView 想去「滚到光标」却没地方可滚，来回试几次就把键盘收掉——
    // 真机表现就是「打着打着键盘自己消失、放着不动也消失」，系统键盘一样。
    // 壳这层不再和 WebKit 抢：直接把 WebView 的高度让到键盘上方，
    // 输入行始终落在可视区里，键盘就不会被反复收起。

    private func startKeyboardAvoidance() {
        let c = NotificationCenter.default
        c.addObserver(self, selector: #selector(keyboardWillChange(_:)),
                      name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        c.addObserver(self, selector: #selector(keyboardWillHide(_:)),
                      name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    @objc private func keyboardWillChange(_ n: Notification) {
        guard let win = view.window,
              let end = (n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
        else { return }
        // 键盘在窗口坐标系里的上沿，换到本视图后再算遮挡高度
        let inView = view.convert(end, from: win)
        applyKeyboardOverlap(max(0, view.bounds.maxY - inView.minY), notification: n)
    }

    @objc private func keyboardWillHide(_ n: Notification) {
        applyKeyboardOverlap(0, notification: n)
    }

    private func applyKeyboardOverlap(_ overlap: CGFloat, notification: Notification) {
        // 不要缩 WebView：一缩 100vh 就跟着变小，整个工作页会被压扁一次（真机已复现）。
        // 只把遮挡高度推给网页，由网页把底部浮条自己抬起来。
        guard let wv = webView else { return }
        kbOverlap = overlap
        let h = Int(overlap.rounded())
        wv.evaluateJavaScript("window.wkKb && window.wkKb(\(h));", completionHandler: nil)
    }

    @objc private func retry() {
        errorShown = false
        boot?.hideFailure()
        autoRetry = 0
        addBoot()
        load()
    }

    // MARK: - WKNavigationDelegate / WKUIDelegate：外链不在壳里打开

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let scheme = url?.scheme?.lowercased() ?? ""
        // 非本站的 http(s)：整页跳转也交给 Safari，壳留在原页面（about:blank / blob / data 这类放行）
        if (scheme == "https" || scheme == "http") && !isOwn(url) {
            openExternal(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    /// target="_blank" / window.open 走这里；不返回新 webView，直接用 Safari 打开
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        openExternal(navigationAction.request.url)
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        BridgeQueue.shared.markReady()   // O6：页面就绪，补发排队中的健康/心率/音乐/电量等最新状态
        pushSafeArea()
        pushPendingAlarm()
        pushPendingDeepLink()   // 小组件深链：页面就绪了再执行，别打进加载中的页面
        WidgetProvisioner.kick()   // 登录态下自动给小组件配对 / 刷缓存（内部节流）
        autoRetry = 0
        webView.isHidden = false       // 内容先亮出来，让启动层在它上面淡出，是交叉溶解不是切
        boot?.finish()
        boot = nil
        if cacheFirstFramePending {
            // O5：首帧可能是缓存里的旧版（旧 JS）。WK 不告诉我们是否命中缓存，
            // 保守做法是冷启动统一静默刷新一次：reloadFromOrigin 绕过缓存拿新 index，
            // 静态资源靠 ?v= 版本号换新。只刷这一次（标志先清），且页面还在首页、
            // 没在加载、App 在前台、没进失败态才刷；刷新失败走原有 fallback/重试逻辑。
            cacheFirstFramePending = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                // 刚从小组件深链进来（AI / 工作页 tab）就别静默刷新，
                // reload 会把刚打开的 AI 面板 / 切好的 tab 冲掉
                let deepLinkFresh = self?.deepLinkAt
                    .map { Date().timeIntervalSince($0) < 5 } ?? false
                guard let self, !self.errorShown, !self.standbyOn, self.netUp,
                      !deepLinkFresh, self.pendingDeepLink == nil,
                      !self.webView.isLoading, self.webView.url == self.homeURL,
                      UIApplication.shared.applicationState == .active else { return }
                BridgeQueue.shared.markNotReady()
                self.webView.reloadFromOrigin()
            }
        }
        // 健康权限不在启动时问：没带 HealthKit 能力的签名会让 requestAuthorization 直接失败，
        // 放在用户主动点「开启健康数据」时再试，启动永远不受影响。
    }

    /// 页面自己重载（启动兜底 location.reload 等）也算未就绪：桥接推送先排队，
    /// didFinish 后补发，别打进正在卸载的旧页面。
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        BridgeQueue.shared.markNotReady()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        NSLog("WK didFail %@ %@ %@", e.domain, String(e.code), failedURL.absoluteString)
        showError(errorHint(for: e))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        NSLog("WK didFailProvisional %@ %@ %@", e.domain, String(e.code), failedURL.absoluteString)
        // 已经断网了就别再换备用入口、别再等 1s/2s/4s：重试再多次也连不上，直接给“没有网络”的卡，
        // 网络一恢复 startNetMonitor 会自动重载。
        if !netUp {
            triedFallback = false
            retryTask?.cancel()
            autoRetry = 0
            showError(errorHint(for: e))
            return
        }
        if !triedFallback {
            triedFallback = true
            load()
            return
        }
        // 冷启动网络没就绪很常见：静默重试 3 轮（1s / 2s / 4s），还不行才弹卡片
        if autoRetry < 3 {
            autoRetry += 1
            let delay = Double(1 << (autoRetry - 1))
            retryTask?.cancel()
            let task = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.triedFallback = false
                self.load()
            }
            retryTask = task
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: task)
            return
        }
        showError(errorHint(for: e))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        showError("页面进程被系统回收，点下面的重试就能恢复。", title: "页面需要重载")
    }

    /// 状态栏跟着系统外观走：浅色用深字、深色用浅字（原来固定 .lightContent，浅色下顶部一片白却配白字）
    override var preferredStatusBarStyle: UIStatusBarStyle {
        traitCollection.userInterfaceStyle == .dark ? .lightContent : .darkContent
    }

    /// 系统切深浅色时，WebView 会把新的 prefers-color-scheme 传给页面；
    /// 这里顺手刷新状态栏和底色，保证壳和页面同时换。
    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle else { return }
        setNeedsStatusBarAppearanceUpdate()
        view.backgroundColor = .systemBackground
        webView?.backgroundColor = .systemBackground
        webView?.scrollView.backgroundColor = .systemBackground
    }

    /// 把原生安全区写进 CSS 变量：壳里 env(safe-area-inset-top) 有时取到 0，
    /// 顶栏就会钻到状态栏/灵动岛下面；--sat 是唯一可信的物理值
    private func pushSafeArea() {
        let top = max(0, view.safeAreaInsets.top)
        let bottom = max(0, view.safeAreaInsets.bottom)
        let js = "document.documentElement.style.setProperty('--sat','\(top)px');document.documentElement.style.setProperty('--sab','\(bottom)px');"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        if message.name == "wkNative" { handleNative(message.body); return }
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        guard #available(iOS 16.1, *) else { return }

        switch cmd {
        case "start":
            let state = contentState(from: body)
            let attrs = DndActivityAttributes(
                title: body["title"] as? String ?? "倒计时",
                subtitle: body["subtitle"] as? String ?? "",
                kind: body["kind"] as? String ?? "task"
            )

            Task { @MainActor in
                for running in Activity<DndActivityAttributes>.activities {
                    await running.end(dismissalPolicy: .immediate)
                }
                if let act = try? Activity.request(attributes: attrs, contentState: state, pushType: nil) {
                    // 有截止时刻的：到点后再留 5 分钟由系统收走；行情类挂 8 小时
                    if let endAt = state.endAt {
                        await act.end(dismissalPolicy: .after(endAt.addingTimeInterval(300)))
                    } else {
                        await act.end(dismissalPolicy: .after(Date().addingTimeInterval(8 * 3600)))
                    }
                }
            }
        case "update":
            let state = contentState(from: body)
            let kind = body["kind"] as? String

            Task { @MainActor in
                for running in Activity<DndActivityAttributes>.activities {
                    if kind == nil || running.attributes.kind == kind {
                        await running.update(using: state)
                        break
                    }
                }
            }
        case "end":
            Task { @MainActor in
                for running in Activity<DndActivityAttributes>.activities {
                    await running.end(dismissalPolicy: .immediate)
                }
            }
        default:
            break
        }
    }

    /// 到点提醒：网页把任务清单整批推过来，这里同步成系统本地通知（带声音、时间敏感）
    private func handleNative(_ body: Any) {
        guard let dict = body as? [String: Any], let cmd = dict["cmd"] as? String else { return }
        let center = UNUserNotificationCenter.current()

        switch cmd {
        case "sync":
            let tasks = dict["tasks"] as? [[String: Any]] ?? []
            syncAlarms(tasks)
        case "health":
            HealthBridge.shared.start()
        case "hr":
            // 2026-11-29 性能：网页按需开/关蓝牙心率扫描（待机进入→开，退出→关）
            let hrOn = (dict["on"] as? Int) ?? ((dict["on"] as? Bool) == true ? 1 : 0)
            if hrOn != 0 { BleHeart.shared.start() } else { BleHeart.shared.stop() }
        case "batt":
            pushBattery()
        case "music":
            MusicNow.shared.command(dict)
            // 停止/暂停后把自己激活的 playback 会话还回去，否则 App 会一直以「在放音频」的身份留在后台
            let act = (dict["act"] as? String) ?? ""
            if act == "stop" || act == "pause" { restoreAudioAfterRing() }
        case "orient":
            // 待机固定横屏、应用固定竖屏。由网页在 sbOpen/sbClose 时通知
            let on = (dict["on"] as? Int) ?? ((dict["on"] as? Bool) == true ? 1 : 0)
            (UIApplication.shared.delegate as? OrientationControlling)?.setLandscape(on != 0)
        case "awake":
            // 待机页右上角呼吸点涨到最大时打过来一次：打开/关掉系统的自动锁屏。
            // 网页侧拦不住 iOS 的自动暗屏，只有这里把 isIdleTimerDisabled 打开才真正常亮。
            let on = (dict["on"] as? Int) ?? ((dict["on"] as? Bool) == true ? 1 : 0)
            DispatchQueue.main.async { UIApplication.shared.isIdleTimerDisabled = (on != 0) }
        case "stop":
            if let id = dict["id"] as? String, !id.isEmpty {
                let full = "wk-" + id
                notifyQueue.async {
                    center.removePendingNotificationRequests(withIdentifiers: [full])
                    center.removeDeliveredNotifications(withIdentifiers: [full])
                }
            }
        case "standby":
            standbyOn = (dict["on"] as? Bool) ?? true
            syncStandbyPlayer()
            reportNativeState()
        case "vibe":
            if (dict["stop"] as? Bool) == true { return }
            vibrate()
        case "haptic":
            let style = (dict["style"] as? String) ?? ""
            let intensity = (dict["intensity"] as? NSNumber)?.doubleValue ?? 0
            playHaptic(style: style, intensity: intensity)
        case "screenDim":
            setStandbyDim((dict["on"] as? Bool) ?? false)
        case "tone":
            playTone(loop: (dict["loop"] as? Bool) ?? false)
        case "ring":
            // 弹消息一条消息搞定：先震再响，网页不用发两次、也不会因为中间报错只响不震
            vibrate()
            playTone(loop: (dict["loop"] as? Bool) ?? false)
        case "ringStop":
            stopTone()
        case "open":
            // 网页主动请求打开外链（如 DeepSeek 充值页）
            if let raw = dict["url"] as? String, let u = URL(string: raw) { openExternal(u) }
        case "test":
            // 网页「试听」：除了壳内响铃，再排一条 8 秒后的系统通知，锁屏上能不能收到一试便知
            scheduleTestNotification(seconds: 8)
        case "openSettings":
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
        default:
            break
        }
    }

    /// 排到系统通知里的提醒。
    /// 原来每次同步都先把「wk-」开头的待发通知全部撤掉再重排：撤和排是异步的，
    /// 恰好跨在到点那一秒时，撤可能落在排之后，把马上要响的那条吃掉——这就是「偶尔到点不响」。
    /// 现在只撤「新清单里已经没有的」，清单里还在的原样覆盖（同一个 id 的 add 本身就是替换）。
    private var scheduledIDs: [String] = []

    private func syncAlarms(_ tasks: [[String: Any]]) {
        notifyQueue.async { [weak self] in self?.buildAlarms(tasks) }
    }

    private func buildAlarms(_ tasks: [[String: Any]]) {
        let center = UNUserNotificationCenter.current()
        var fresh: [(id: String, date: Date, request: UNNotificationRequest)] = []
        for t in tasks {
            guard let when = t["when"] as? String,
                  let date = Self.localDate(when) else { continue }
            let rawID = (t["id"] as? String) ?? UUID().uuidString
            let content = UNMutableNotificationContent()
            content.title = (t["title"] as? String) ?? "到点提醒"
            content.body = (t["meta"] as? String) ?? (t["note"] as? String) ?? ""
            // 自带提示音（约 3 秒两拍，比系统"咚"更能听见）；找不到文件就走系统默认
            content.sound = Bundle.main.url(forResource: "alarm", withExtension: "wav") != nil
                ? UNNotificationSound(named: UNNotificationSoundName("alarm.wav"))
                : UNNotificationSound.default
            content.threadIdentifier = "wk-alarm"
            content.categoryIdentifier = "WK_ALARM"   // F4：通知按钮（完成/延后）靠这个 category
            // F4 snooze 重排靠 userInfo 里的 id/title/body 还原同款通知
            content.userInfo = ["id": rawID, "title": content.title, "body": content.body]
            if #available(iOS 15.0, *) { content.interruptionLevel = .timeSensitive }

            let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: date)
            let trigger = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
            let full = "wk-" + rawID
            fresh.append((full, date, UNNotificationRequest(identifier: full, content: content, trigger: trigger)))
        }
        // O4：iOS 待发通知上限 64 条，超了系统会静默丢弃多出的。按触发时间排序，
        // 只排最近 60 条，留 4 条名额给测试通知/临时提醒；被裁掉的条数回报给页面。
        // freshIDs 只含保留下来的：之前排过、这次被裁掉的会被下面 stale 清理撤掉，
        // 不会继续占名额。清单下次同步时（旧的响过/删了）被裁的自然会补排进来。
        let sorted = fresh.sorted { $0.date < $1.date }
        let kept = Array(sorted.prefix(60))
        let trimmed = sorted.count - kept.count
        let freshIDs = Set(kept.map { $0.id })
        // 以前只删「本次进程排过的」id，进程一重启 scheduledIDs 就是空的：
        // 上次会话排进系统、这次清单里已经没有的提醒（任务删了 / 改期了 / 换了一天）会留在系统里，
        // 到点照样响，还占 iOS 的 64 条待发名额。这里直接按系统里的真实清单兜底清一遍。
        center.getPendingNotificationRequests { pending in
            // F4 snooze 通知 id 是 wk-<id>-snooze-<ts>，不在网页清单里，
            // 对账时必须排除，否则用户刚点的「10 分钟后」会被下一次 sync 误删。
            let stale = pending.map { $0.identifier }
                .filter { $0.hasPrefix("wk-") && $0 != "wk-test"
                    && !$0.contains("-snooze-") && !freshIDs.contains($0) }
            if !stale.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: stale)
                center.removeDeliveredNotifications(withIdentifiers: stale)
            }
            self.addAlarms(kept, freshIDs, trimmed: trimmed)
        }
    }

    private func addAlarms(_ fresh: [(id: String, date: Date, request: UNNotificationRequest)],
                           _ freshIDs: Set<String>, trimmed: Int) {
        let center = UNUserNotificationCenter.current()
        let group = DispatchGroup()
        let lock = NSLock()
        var errMsg = ""
        for item in fresh {
            group.enter()
            center.add(item.request) { error in
                if let error = error {
                    lock.lock(); errMsg = "排入失败：\(error.localizedDescription)"; lock.unlock()
                }
                group.leave()
            }
        }
        scheduledIDs = Array(freshIDs)
        group.notify(queue: .main) { [weak self] in
            self?.nativeDiag.lastError = errMsg
            self?.nativeDiag.trimmed = trimmed   // O4：被 60 条上限裁掉的条数
            self?.reportNativeState()
        }
    }

    private func scheduleTestNotification(seconds: TimeInterval) {
        let content = UNMutableNotificationContent()
        content.title = "测试提醒"
        content.body = "这是 App 排进系统的通知，锁屏上能看到它，说明到点提醒走得通"
        content.sound = Bundle.main.url(forResource: "alarm", withExtension: "wav") != nil
            ? UNNotificationSound(named: UNNotificationSoundName("alarm.wav"))
            : UNNotificationSound.default
        content.threadIdentifier = "wk-alarm"
        content.categoryIdentifier = "WK_ALARM"   // F4：测试通知也带按钮，和正式提醒一致
        if #available(iOS 15.0, *) { content.interruptionLevel = .timeSensitive }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(seconds, 1), repeats: false)
        UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: "wk-test", content: content, trigger: trigger)
        ) { [weak self] error in
            if let error = error { self?.nativeDiag.lastError = "测试通知排入失败：\(error.localizedDescription)" }
        }
    }

    private struct NativeDiag { var auth = ""; var pending = 0; var lastError = ""; var trimmed = 0 }
    private var nativeDiag = NativeDiag()

    /// 把真实状态回给页面：权限、已排进系统的条数、最近一次错误。
    /// 以前这里固定回 true，权限被拒 / 排入失败页面完全不知道，表现就是「到点没反应，也没任何提示」。
    private func reportNativeState() {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { [weak self] settings in
            guard let self else { return }
            let raw = settings.authorizationStatus
            let auth: String
            switch raw {
            case .authorized, .provisional, .ephemeral: auth = "yes"
            case .denied: auth = "no"
            default: auth = "ask"
            }
            center.getPendingNotificationRequests { reqs in
                let pending = reqs.filter { $0.identifier.hasPrefix("wk-") && $0.identifier != "wk-test" }.count
                self.nativeDiag.auth = auth
                self.nativeDiag.pending = pending
                let js = "window.wkNativeState && window.wkNativeState(" + (auth == "yes" ? "true" : "false")
                    + ", true, " + (self.standbyOn ? "true" : "false")
                    + ", {auth:'" + auth + "',pending:" + String(pending)
                    + ",trimmed:" + String(self.nativeDiag.trimmed)
                    + ",err:" + Self.jsString(self.nativeDiag.lastError) + "})"
                BridgeQueue.shared.enqueue(js: js, key: "nativeState")   // O6
            }
        }
    }

    private static func jsString(_ s: String) -> String {
        // 把任意字符串转成一段合法的 JS 字符串字面量（带引号），错误信息里有引号 / 换行也不会把脚本弄坏
        guard let data = try? JSONSerialization.data(withJSONObject: [s]),
              let text = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(text.dropFirst().dropLast())
    }

    /// 页面传的是本地墙钟 "YYYY-MM-DD HH:MM"，按设备本地时区还原
    private static func localDate(_ s: String) -> Date? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd HH:mm"
        return f.date(from: String(s.prefix(16)))
    }

    private var standbyOn = false   // 待机页自己的后台保活，默认关
    private var tonePlayer: AVAudioPlayer?

    /// 铃声交给原生播：Web Audio 在壳里经常被挂起（静音、没手势），原生播放最可靠
    private var ringWanted = false
    private var ringGen = 0

    private func playTone(loop: Bool) {
        if loop, let p = tonePlayer, p.isPlaying { return }
        ringWanted = true
        ringGen &+= 1
        let gen = ringGen
        // 抢会话（duckOthers + 激活）会阻塞调用线程，赶上别的 App 在用音频能卡好几秒。
        // 它原来是直接在主线程上做的，正好落在「点掉提醒 → 停铃 → 又起铃」这条链里。
        // 现在放到后台队列，做完再回主线程起播。
        let wantLoop = loop
        audioQueue.async { [weak self] in
            var diag = ""
            do { try self?.duckAudioSession() } catch { diag += "sess:\(error.localizedDescription) " }
            DispatchQueue.main.async {
                guard let self, self.ringWanted, gen == self.ringGen else { return }
                self.startTone(loop: wantLoop, diag: diag)
            }
        }
    }

    private func startTone(loop: Bool, diag: String) {
        guard let url = Bundle.main.url(forResource: "alarm", withExtension: "wav") else {
            reportTone("no-file"); return
        }
        do {
            let p = try AVAudioPlayer(contentsOf: url)
            p.numberOfLoops = loop ? -1 : 0
            p.volume = 1.0
            p.delegate = self
            p.prepareToPlay()
            tonePlayer?.stop()
            let started = p.play()
            tonePlayer = p
            if started {
                reportTone(diag.isEmpty ? "ok" : "ok-\(diag)")
            } else {
                AudioServicesPlayAlertSound(1005)   // 兜底：系统提示音
                reportTone("play-false-\(diag)")
            }
        } catch {
            AudioServicesPlayAlertSound(1005)
            reportTone("player:\(error.localizedDescription)")
        }
    }

    private func reportTone(_ msg: String) {
        let js = "window.wkToneResult && window.wkToneResult(\"\(msg)\")"
        BridgeQueue.shared.enqueue(js: js, key: "tone")   // O6
    }

    private func stopTone() {
        let p = tonePlayer
        tonePlayer = nil
        ringWanted = false
        ringGen &+= 1                        // 让排队中的起播作废，别再响回来
        audioQueue.async { p?.stop() }       // AVAudioPlayer.stop() 也可能卡，主线程不等
        restoreAudioAfterRing()
    }

    /// 铃声（非循环）自己播完了：把会话还回去，音乐音量立刻恢复
    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard player === tonePlayer else { return }
        tonePlayer = nil
        restoreAudioAfterRing()
    }

    /// 响完收尾：后台保活还在跑就留在「playback + mix」，否则彻底退回 ambient 并解除激活
    private func restoreAudioAfterRing() {
        if standbyPlayer?.isPlaying == true {
            keepAliveAudioSession()
        } else {
            idleAudioSession()
        }
    }

    // MARK: - 音频会话

    /// 空闲态：ambient + mix，从不激活会话，绝不压低任何人的音乐
    private func idleAudioSession() {
        // 切分类 / 解除激活会阻塞调用线程（正赶上别的 App 在用音频时尤其狠）。
        // 它跑在桥消息的回调里，也就是主线程 —— 之前点「知道了」卡五六秒就是它。挪到后台队列，主线程不等。
        audioQueue.async {
            let s = AVAudioSession.sharedInstance()
            try? s.setCategory(.ambient, mode: .default, options: [.mixWithOthers])
            try? s.setActive(false, options: [.notifyOthersOnDeactivation])
        }
    }
    private let audioQueue = DispatchQueue(label: "stocks.audio.session", qos: .userInitiated)
    // 系统通知的增删走 XPC，赶上通知中心忙的时候会卡好几秒。这些调用本来就在主线程上
    // （桥消息回调里），一卡界面就没反应 —— 现在全部丢到这条后台队列。
    private let notifyQueue = DispatchQueue(label: "stocks.notify", qos: .utility)

    /// 响铃态：用 ambient 而不是 playback —— 这样系统静音拨片一拨就真的不响，
    /// 只有非静音（响铃）时才出声；同时 mixWithOthers 不压低别人的音乐。
    /// 震动不受静音开关影响，静音时照样震，所以「非静音=震动+铃声」「静音=只震动」。
    private func duckAudioSession() throws {
        let s = AVAudioSession.sharedInstance()
        try s.setCategory(.ambient, mode: .default, options: [.mixWithOthers])
        try s.setActive(true)
    }

    /// 闲置降亮：只改 UIScreen 亮度，不动系统设置；记住进入前的值，唤醒 / 退出待机时还原。
    private func setStandbyDim(_ on: Bool) {
        if on {
            guard UIApplication.shared.applicationState == .active else { return }
            if standbyBrightness == nil { standbyBrightness = UIScreen.main.brightness }
            guard let base = standbyBrightness else { return }
            // 闲置降亮只压到原值的 6%（O1，原 12% 还是偏亮）：待机页本来就是一片糊开的底色，
            // 再亮也只是在烧屏和烧电池，不是在看内容。下限 0.03 保留，不至于黑到看不见表盘。
            let target = min(base, max(0.03, base * 0.06))
            rampBrightness(to: target, duration: 0.8)
        } else {
            guard let base = standbyBrightness else { return }
            standbyBrightness = nil
            rampBrightness(to: base, duration: 0.28)
        }
    }

    private func rampBrightness(to target: CGFloat, duration: TimeInterval) {
        brightnessRampTimer?.invalidate()
        let start = UIScreen.main.brightness
        guard abs(target - start) > 0.002 else {
            UIScreen.main.brightness = target
            brightnessRampTimer = nil
            return
        }
        let began = Date()
        let timer = Timer(timeInterval: 1.0 / 30.0, repeats: true) { [weak self] t in
            guard let self else { t.invalidate(); return }
            let p = min(1, Date().timeIntervalSince(began) / duration)
            UIScreen.main.brightness = start + (target - start) * CGFloat(p)
            if p >= 1 {
                t.invalidate()
                self.brightnessRampTimer = nil
            }
        }
        brightnessRampTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    deinit {
        netMonitor.cancel()
        brightnessRampTimer?.invalidate()
        if let standbyBrightness { UIScreen.main.brightness = standbyBrightness }
    }

    /// 长按进度的分级触感。final 在重击之后再叠一记系统长震，作为「闭合」的落点。
    private func playHaptic(style rawStyle: String, intensity rawIntensity: Double) {
        let name = rawStyle.lowercased()
        let style: UIImpactFeedbackGenerator.FeedbackStyle
        switch name {
        case "light": style = .light
        case "heavy", "final": style = .heavy
        case "soft": style = .soft
        case "rigid": style = .rigid
        default: style = .medium
        }
        let intensity = CGFloat(min(1, max(0, rawIntensity)))
        let gen = UIImpactFeedbackGenerator(style: style)
        gen.prepare()
        gen.impactOccurred(intensity: intensity)
        if name == "final" {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
                AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
            }
        }
    }

    /// 弹消息的震动：先给一记明确的触感，再叠系统长震，比只调其中一个更容易被感知
    private func vibrate() {
        let gen = UINotificationFeedbackGenerator()
        gen.prepare()
        gen.notificationOccurred(.warning)
        AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
    }

    /// 后台保活态：playback 但要 mixWithOthers —— 静音循环必须和别人共存，不能 duck
    private func keepAliveAudioSession() {
        audioQueue.async {
            let s = AVAudioSession.sharedInstance()
            try? s.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try? s.setActive(true)
        }
    }
    private var standbyPlayer: AVAudioPlayer?
    private var standbyBrightness: CGFloat?
    private var brightnessRampTimer: Timer?

    @objc private func willResignActive() {
        // 抢在系统拍照之前把封面提交上屏（见 viewDidLoad 里的说明）
        holdBootForResume(flush: true)
    }

    @objc private func enterBackground() {
        wentBackground = true
        setStandbyDim(false)          // 切后台先还原系统亮度，别把整块屏留在暗档
        syncStandbyPlayer()
        holdBootForResume()
    }

    /// 进后台就把启动层"就位"盖上（不播动画）：系统留下的快照因此是这一层，
    /// 回前台第一帧直接是它，不会再先闪一下上次的网页内容。
    private func holdBootForResume(flush: Bool = false) {
        guard !errorShown else { return }         // 失败态正写着，别把她盖掉
        guard !standbyOn else { return }         // 待机/床头钟在跑时不盖：快照要留住表盘，不能变成 Wisdom
        if boot == nil { addBoot() }
        guard let b = boot else { return }
        b.hold()
        // 双保险：内容本身先藏起来。这样即使系统拍照的时机比我们想的更早
        // （或快照来自上一轮的后台画面），快照里也只有这一层，不可能出现持仓页。
        webView?.isHidden = true
        if flush {
            // 只加视图不 commit，系统拍照时这一层还在图层树外，快照依旧是网页内容。
            view.bringSubviewToFront(b)
            b.setNeedsLayout()
            b.layoutIfNeeded()
            view.layoutIfNeeded()
            CATransaction.flush()
        }
        bootHeldForResume = true
    }

    /// 回前台：先确认网页还活着，活着就 0.2 秒内让开；真需要重载（进程被回收）就留着盖到加载完。
    private func releaseBootAfterResumeIfAlive() {
        guard bootHeldForResume else { return }
        bootHeldForResume = false
        guard let wv = webView, wv.url != nil, !wv.isLoading, !errorShown else { return }
        // 用一次极短的 JS 探活再决定：进程被回收时这条会失败，那就把启动层留给重载用
        wv.evaluateJavaScript("1", completionHandler: { [weak self] _, err in
            guard let self else { return }
            guard err == nil, !self.errorShown else { return }
            self.webView?.isHidden = false
            self.boot?.finishFast()
            self.boot = nil
        })
    }
    @objc private func enterForeground() {
        syncStandbyPlayer()
        sendForeground()      // 网页可能被系统冻住，主动叫醒它撤掉待机品牌卡
        reportNativeState()   // 回到前台把权限 / 已排条数刷新给页面
        // 留一小拍给快照交棒：快照一撤，这一层已经在位，然后活着就立刻让开
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
            self?.releaseBootAfterResumeIfAlive()
        }
    }

    private func sendForeground() {
        webView?.evaluateJavaScript("window.sbForeground && window.sbForeground();", completionHandler: nil)
    }

    /// 待机保活（O7）：默认不用静音音频吊进程——到点提醒靠已排进系统的本地通知兜底
    /// （进程被杀也响），偶尔刷新靠 BGTaskScheduler（StandbyBackground）。
    /// 旧静音循环只在 UserDefaults "standby.keepAliveAudio" 打开时才跑（默认关，可回退）：
    /// 那时进后台播静音循环（audio 后台模式），锁屏时页面定时器还在跑、能自己响铃+震动。
    private func syncStandbyPlayer() {
        // 这里读 applicationState、建 AVAudioPlayer：主线程限定，兜底再拦一次。
        guard Thread.isMainThread else {
            DispatchQueue.main.async { [weak self] in self?.syncStandbyPlayer() }
            return
        }
        let want = standbyOn
        guard want else {
            standbyPlayer?.stop(); standbyPlayer = nil
            StandbyBackground.shared.cancelRefresh()
            restoreAudioAfterRing()          // 关掉保活也要把会话还回 ambient，别一直挂着
            return
        }
        let bg = UIApplication.shared.applicationState == .background
        if bg { StandbyBackground.shared.scheduleRefresh() }   // O7：进后台排一次系统刷新
        guard StandbyBackground.keepAliveAudioEnabled else {
            // 默认路径：不播静音音频。确保旧播放器停掉、会话还回去，
            // 到点靠本地通知、刷新靠 BG 任务（见 StandbyBackground 头注释）。
            if standbyPlayer != nil {
                standbyPlayer?.stop(); standbyPlayer = nil
                restoreAudioAfterRing()
            }
            return
        }
        if bg, standbyPlayer == nil,
           let url = Bundle.main.url(forResource: "standby", withExtension: "wav") {
            if let p = try? AVAudioPlayer(contentsOf: url) {
                // 保活音频用 mix 会话：既能在后台跑，又不会把正在听的歌压成蚊子声
                keepAliveAudioSession()
                p.numberOfLoops = -1
                p.volume = 0.01          // 几乎无声，只为保活
                p.play()
                standbyPlayer = p
            }
        } else if !bg {
            standbyPlayer?.stop(); standbyPlayer = nil
            restoreAudioAfterRing()
        }
    }

    /// 系统通知被点开：把提醒 id 交回网页（页面可能还没加载完，先存着，didFinish 再补发）
    func deliverAlarm(_ rawID: String) {
        pendingAlarmID = rawID
        alarmAttempt = 0
        pushPendingAlarm()
    }

    /// 只认网页明确回了一个 true 才算送达。
    /// 原来 evaluateJavaScript 返回 nil / undefined 也算成功，冷启动时网页还没注册
    /// window.wkNativeAlarm，id 就被清掉了，用户只能点进工作页靠轮询补弹。
    private func pushPendingAlarm() {
        guard let id = pendingAlarmID, let webView = self.webView else { return }
        alarmRetry?.cancel()
        let literal = Self.jsStringLiteral(id)
        let js = """
        (function () {
          try {
            if (typeof window.wkNativeAlarm !== "function") return false;
            window.wkNativeAlarm(\(literal));
            return true;
          } catch (e) { return false; }
        })()
        """
        webView.evaluateJavaScript(js) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self = self, self.pendingAlarmID == id else { return }
                if error == nil, let ok = result as? Bool, ok {
                    self.pendingAlarmID = nil
                    self.alarmAttempt = 0
                    return
                }
                // 页面还在加载 / 刚被杀掉重载：几百毫秒后再试，直到脚本注册了桥接函数
                guard self.alarmAttempt < 40 else { return }
                self.alarmAttempt += 1
                let delay = min(1.0, 0.25 + Double(self.alarmAttempt) * 0.15)
                let task = DispatchWorkItem { [weak self] in self?.pushPendingAlarm() }
                self.alarmRetry = task
                DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: task)
            }
        }
    }

    // MARK: - 小组件深链（stockslive://）

    /// ai = 打开工作页 AI 助手创建输入；work = 切工作页对应 pane（sch/focus/shift）；
    /// market = 行情（旧链）；page = 通知深链页名（hold/note/analysis/mark/news/agent/inbox，
    /// 白名单在 AppDelegate 与下面 JS 两处都洗一遍）
    enum DeepLink: Equatable {
        case ai
        case work(String)
        case market
        case page(String)
    }

    /// AppDelegate 收到 stockslive:// 深链后转到这里。
    /// 页面可能还没加载完（冷启动点小组件），先存 pending，didFinish 后执行，
    /// 和 deliverAlarm 同一套路。
    func openDeepLink(_ link: DeepLink) {
        pendingDeepLink = link
        deepLinkAttempt = 0
        deepLinkAt = Date()
        pushPendingDeepLink()
    }

    /// 只认网页明确回了 true 才算送达（ensureLazy / setView 已注册）；
    /// 没就绪就隔几百毫秒重试，冷启动加载慢也等得起。
    /// JS 全局函数：setView / ensureLazy 在 app-base，wkSetPane / openWorkAi
    /// 在懒加载的 app-work，所以先 ensureLazy(["work"]) 再切页调函数；
    /// openWorkAi 自带聚焦输入框。
    private func pushPendingDeepLink() {
        guard let link = pendingDeepLink, let webView = self.webView else { return }
        deepLinkRetry?.cancel()
        let action: String
        switch link {
        case .ai:
            action = "if (typeof openWorkAi === \"function\") openWorkAi();"
        case .market, .page:
            action = ""
        case .work(let rawTab):
            // tab 只认白名单，拼进 JS 前先洗干净
            let tab = ["sch", "focus", "shift"].contains(rawTab) ? rawTab : "sch"
            action = "if (typeof wkSetPane === \"function\") wkSetPane(\"\(tab)\");"
        }
        let js: String
        if case .page(let rawPage) = link {
            // 页名只认白名单，拼进 JS 前先洗干净；优先调网页的 wkOpenView（与 ?view= 同一套），
            // 老缓存网页还没有它时走下面的等价兜底（setView/ensureLazy 现有函数）。
            let page = ["hold", "note", "analysis", "mark", "news", "agent", "inbox"]
                .contains(rawPage) ? rawPage : "hold"
            js = """
            (function () {
              try {
                if (typeof setView !== "function") return false;
                var v = "\(page)";
                if (typeof window.wkOpenView === "function") return !!window.wkOpenView(v);
                if (v === "hold") { setView("hold"); return true; }
                if (v === "agent" || v === "inbox") {
                  setView("agent");
                  var ib = document.getElementById("agp-inbox");
                  var btn = document.getElementById("agp-inbox-btn");
                  if (ib && btn && ((v === "inbox") === ib.classList.contains("hidden"))) btn.click();
                  return true;
                }
                if (typeof ensureLazy !== "function") return false;
                if (v === "news") {
                  ensureLazy(["note", "tag"]).then(function () {
                    if (typeof openDigestPanel === "function") openDigestPanel();
                  });
                  return true;
                }
                // note / analysis / mark：记录页三档，先定档再切页
                if (typeof state !== "undefined" && state) { state.noteKind = v; state.noteTag = ""; }
                ensureLazy(["note", "tag"]).then(function () { setView("note"); });
                return true;
              } catch (e) { return false; }
            })()
            """
        } else if link == .market {
            js = """
            (function () {
              try {
                if (typeof setView !== "function") return false;
                setView("hold");
                return true;
              } catch (e) { return false; }
            })()
            """
        } else {
            js = """
            (function () {
              try {
                if (typeof ensureLazy !== "function" || typeof setView !== "function") return false;
                ensureLazy(["work"]).then(function () { setView("work"); \(action) });
                return true;
              } catch (e) { return false; }
            })()
            """
        }
        webView.evaluateJavaScript(js) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self = self, self.pendingDeepLink == link else { return }
                if error == nil, let ok = result as? Bool, ok {
                    self.pendingDeepLink = nil
                    self.deepLinkAttempt = 0
                    return
                }
                guard self.deepLinkAttempt < 60 else { return }
                self.deepLinkAttempt += 1
                let delay = min(1.0, 0.25 + Double(self.deepLinkAttempt) * 0.15)
                let task = DispatchWorkItem { [weak self] in self?.pushPendingDeepLink() }
                self.deepLinkRetry = task
                DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: task)
            }
        }
    }

    private static func jsStringLiteral(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed),
              let text = String(data: data, encoding: .utf8) else { return "\"\"" }
        return text
    }

    /// 把 JS 传来的 payload 转成 Activity 的 ContentState；endAt 为 0 / 缺失表示不是倒计时
    private func contentState(from body: [String: Any]) -> DndActivityAttributes.ContentState {
        let ms = (body["endAt"] as? NSNumber)?.doubleValue ?? 0
        return DndActivityAttributes.ContentState(
            endAt: ms > 0 ? Date(timeIntervalSince1970: ms / 1000) : nil,
            big: body["big"] as? String ?? "",
            small: body["small"] as? String ?? "",
            tone: (body["tone"] as? NSNumber)?.intValue ?? 0,
            progress: (body["progress"] as? NSNumber)?.doubleValue ?? -1,
            ringText: body["ring"] as? String ?? "",
            badge: body["badge"] as? String ?? "",
            leftText: body["left"] as? String ?? "",
            rightText: body["right"] as? String ?? "",
            line1: body["line1"] as? String ?? "",
            line2: body["line2"] as? String ?? "",
            bpm: (body["bpm"] as? NSNumber)?.intValue,
            hr: (body["hr"] as? [NSNumber])?.map { $0.doubleValue },
            hrAvg: (body["hrAvg"] as? NSNumber)?.intValue,
            hrPeak: (body["hrPeak"] as? NSNumber)?.intValue,
            hrZone: body["hrZone"] as? String,
            hrMins: (body["hrMins"] as? NSNumber)?.intValue
        )
    }
}
