import UIKit

/// 原生启动层：在黑底上手写 Wisdom，等网页首帧/登录态就绪后淡出。
/// 只负责盖住 WebView 载入阶段，绝不再显示系统菊花。
final class BootSplashView: UIView {
    private let word = UILabel()
    private let sub = UILabel()
    private let hint = UILabel()
    private let bg = CAGradientLayer()
    private var hintTimer: Timer?

    // 失败态：不另起一张卡，直接把话说在这一层里（写在 Wisdom 下面那一段空处）
    private let failTitle = UILabel()
    private let failBody = UILabel()
    private let failBtn = UIButton(type: .system)
    private var retryHandler: (() -> Void)?
    private var failing = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        isUserInteractionEnabled = false

        bg.colors = [
            UIColor(red: 0.02, green: 0.03, blue: 0.09, alpha: 1).cgColor,
            UIColor.black.cgColor,
            UIColor(red: 0.09, green: 0.01, blue: 0.06, alpha: 1).cgColor,
        ]
        bg.locations = [0, 0.55, 1]
        bg.startPoint = CGPoint(x: 0.1, y: 0)
        bg.endPoint = CGPoint(x: 0.9, y: 1)
        layer.addSublayer(bg)

        word.text = "Wisdom"
        word.textAlignment = .center
        word.textColor = .white
        word.font = UIFont(name: "SnellRoundhand-Bold", size: 64)
            ?? UIFont.italicSystemFont(ofSize: 64)
        word.adjustsFontSizeToFitWidth = true
        word.minimumScaleFactor = 0.7
        word.numberOfLines = 1
        word.layer.shadowColor = UIColor(red: 0.72, green: 0.80, blue: 1, alpha: 1).cgColor
        word.layer.shadowOpacity = 0.22
        word.layer.shadowRadius = 18
        word.layer.shadowOffset = .zero
        addSubview(word)

        sub.text = "黄杨科技"
        sub.textAlignment = .center
        sub.textColor = UIColor.white.withAlphaComponent(0.40)
        sub.font = .systemFont(ofSize: 12, weight: .medium)
        sub.layer.shadowColor = UIColor.black.cgColor
        sub.layer.shadowOpacity = 0.5
        sub.layer.shadowRadius = 4
        addSubview(sub)

        hint.text = "长时间没反应？检查一下网络连接"
        hint.textAlignment = .center
        hint.font = .systemFont(ofSize: 11, weight: .regular)
        hint.alpha = 0
        addSubview(hint)

        failTitle.textAlignment = .center
        failTitle.font = .systemFont(ofSize: 16, weight: .semibold)
        failTitle.numberOfLines = 1
        failTitle.isHidden = true
        addSubview(failTitle)

        failBody.textAlignment = .center
        failBody.font = .systemFont(ofSize: 13, weight: .regular)
        failBody.numberOfLines = 0
        failBody.isHidden = true
        addSubview(failBody)

        failBtn.titleLabel?.font = .systemFont(ofSize: 15, weight: .medium)
        failBtn.addTarget(self, action: #selector(onRetryTap), for: .touchUpInside)
        failBtn.isHidden = true
        addSubview(failBtn)

        applyTheme()
    }

    /// 启动层跟着系统深浅色走：底色、渐变、字色、阴影一起换，别只改一层。
    private func applyTheme() {
        let dark = traitCollection.userInterfaceStyle == .dark
        backgroundColor = dark
            ? .black
            : UIColor(red: 0.949, green: 0.953, blue: 0.965, alpha: 1)
        bg.colors = dark
            ? [UIColor(red: 0.02, green: 0.03, blue: 0.09, alpha: 1).cgColor,
               UIColor.black.cgColor,
               UIColor(red: 0.09, green: 0.01, blue: 0.06, alpha: 1).cgColor]
            : [UIColor(red: 0.86, green: 0.89, blue: 0.99, alpha: 1).cgColor,
               UIColor(red: 0.949, green: 0.953, blue: 0.965, alpha: 1).cgColor,
               UIColor(red: 0.97, green: 0.90, blue: 0.97, alpha: 1).cgColor]
        word.textColor = dark
            ? .white
            : UIColor(red: 0.11, green: 0.13, blue: 0.20, alpha: 1)
        word.layer.shadowColor = (dark
            ? UIColor(red: 0.72, green: 0.80, blue: 1, alpha: 1)
            : UIColor(red: 0.26, green: 0.37, blue: 0.74, alpha: 1)).cgColor
        word.layer.shadowOpacity = dark ? 0.22 : 0.16
        sub.textColor = dark
            ? UIColor.white.withAlphaComponent(0.40)
            : UIColor(red: 0.09, green: 0.10, blue: 0.12, alpha: 0.46)
        sub.layer.shadowOpacity = dark ? 0.5 : 0
        failTitle.textColor = dark
            ? .white
            : UIColor(red: 0.11, green: 0.13, blue: 0.20, alpha: 1)
        failBody.textColor = dark
            ? UIColor.white.withAlphaComponent(0.62)
            : UIColor(red: 0.09, green: 0.10, blue: 0.12, alpha: 0.62)
        failBtn.setTitleColor(dark
            ? UIColor(red: 0.36, green: 0.62, blue: 1, alpha: 1)
            : UIColor(red: 0.10, green: 0.34, blue: 0.86, alpha: 1), for: .normal)
        hint.textColor = dark
            ? UIColor.white.withAlphaComponent(0.34)
            : UIColor(red: 0.09, green: 0.10, blue: 0.12, alpha: 0.40)
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) else { return }
        applyTheme()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        bg.frame = bounds
        let h: CGFloat = 76
        let w = bounds.width - 72

        guard failing else {
            // 正常态：签名独占居中，黄杨科技在下面一行
            word.frame = CGRect(x: 28, y: bounds.midY - h / 2 - 8, width: bounds.width - 56, height: h)
            sub.frame = CGRect(x: 0, y: word.frame.maxY + 4, width: bounds.width, height: 18)
            hint.frame = CGRect(x: 0, y: sub.frame.maxY + 12, width: bounds.width, height: 16)
            return
        }

        // 失败态：签名 + 标题 + 正文 + 重试，四段按固定间距**整组垂直居中**，
        // 每段都按自己实测高度往下排（上一版把间距写死 10pt，正文直接压到标题上）。
        let titleH = failTitle.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude)).height
        let bodyH = failBody.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude)).height
        failBtn.sizeToFit()
        let btnW = max(48, failBtn.bounds.width)
        let btnH: CGFloat = 30

        let gapTitle: CGFloat = 34
        let gapBody: CGFloat = 8
        let gapBtn: CGFloat = 10
        let total = h + gapTitle + titleH + gapBody + bodyH + gapBtn + btnH
        let top = max(48, (bounds.height - total) / 2)

        word.frame = CGRect(x: 28, y: top, width: bounds.width - 56, height: h)
        sub.frame = CGRect(x: 0, y: word.frame.maxY + 4, width: bounds.width, height: 18)
        hint.frame = CGRect(x: 0, y: sub.frame.maxY + 12, width: bounds.width, height: 16)

        var y = word.frame.maxY + gapTitle
        failTitle.frame = CGRect(x: 36, y: y, width: w, height: titleH)
        y += titleH + gapBody
        failBody.frame = CGRect(x: 36, y: y, width: w, height: bodyH)
        y += bodyH + gapBtn
        failBtn.frame = CGRect(x: (bounds.width - btnW) / 2, y: y, width: btnW, height: btnH)
    }

    @objc private func onRetryTap() {
        retryHandler?()
    }

    /// 失败态：字就写在这一层里，不另起容器，观感是"启动页自己说了一句话"。
    func showFailure(title: String, body: String, retryTitle: String = "重试",
                     onRetry: @escaping () -> Void) {
        quiet()
        failing = true
        isUserInteractionEnabled = true
        retryHandler = onRetry
        failTitle.text = title
        failTitle.isHidden = false
        failBody.text = body
        failBody.isHidden = false
        failBtn.setTitle(retryTitle, for: .normal)
        failBtn.isHidden = false
        sub.isHidden = true
        setNeedsLayout()
        layoutIfNeeded()
    }

    func hideFailure() {
        failing = false
        retryHandler = nil
        failTitle.isHidden = true
        failBody.isHidden = true
        failBtn.isHidden = true
        sub.isHidden = false
        isUserInteractionEnabled = false
        setNeedsLayout()
    }

    /// 首帧就位：这一层是接着系统启动屏（同底色、纯静态）长的，
    /// 再淡入一次就会看出"两段动画"。所以本体不做透明度过渡，
    /// 只让 Wisdom 从 1.03 收到 1（0.32s，几乎察觉不到的一次呼吸），副标直接可见。
    func start() {
        alpha = 1
        word.transform = CGAffineTransform(scaleX: 1.03, y: 1.03)
        sub.alpha = 1
        UIView.animate(withDuration: 0.32, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            self.word.transform = .identity
        }
        // 正常一两秒就交给网页了；真卡在网络上八秒后补一行小字。
        hint.alpha = 0
        hintTimer?.invalidate()
        hintTimer = Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { [weak self] _ in
            guard let self, self.superview != nil else { return }
            UIView.animate(withDuration: 0.3) { self.hint.alpha = 1 }
        }
    }

    /// 切后台前预置：不播入场动画、不挂 8 秒提示，就位等回前台。
    /// 这样系统留下的快照里就是这一层，回前台第一帧不会再闪一下网页内容。
    func hold() {
        hintTimer?.invalidate()
        hintTimer = nil
        hint.alpha = 0
        layer.removeAllAnimations()
        alpha = 1
        word.transform = .identity
        sub.alpha = 1
    }

    /// 立刻撤盖、不播动画：只给"假失活"用（控制中心/通知栏），多留一帧都会看着像闪屏。
    func dropInstant() {
        hintTimer?.invalidate()
        hintTimer = nil
        layer.removeAllAnimations()
        alpha = 0
        removeFromSuperview()
    }

    /// 回前台且无需重载：0.2 秒内让开，别让人等一段动画。
    func finishFast() {
        hintTimer?.invalidate()
        hintTimer = nil
        guard superview != nil else { return }
        UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            self.alpha = 0
        } completion: { _ in
            self.removeFromSuperview()
        }
    }

    /// 这一层被当作错误页的底：别让那行"长时间没反应"再冒出来和错误卡抢话。
    func quiet() {
        hintTimer?.invalidate()
        hintTimer = nil
        hint.alpha = 0
    }

    func finish() {
        hintTimer?.invalidate()
        hintTimer = nil
        guard superview != nil else { return }
        UIView.animate(withDuration: 0.38, delay: 0, options: [.curveEaseInOut]) {
            self.alpha = 0
            self.word.transform = CGAffineTransform(scaleX: 1.015, y: 1.015)
        } completion: { _ in
            self.removeFromSuperview()
        }
    }
}
