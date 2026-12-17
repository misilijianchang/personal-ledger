import UIKit
import WebKit

/// 壳的主界面：全屏 WKWebView 加载台账页面。
///
/// 设计取舍：
/// - 不包 UINavigationController，页面自带顶栏，原生导航会重复占掉一行。
/// - 首次启动先弹地址设置；之后摇一摇可随时改地址（换 Wi-Fi / IP 变了）。
/// - 加载失败不白屏，给出手动重试与改地址入口。
final class RootViewController: UIViewController {

    private var webView: WKWebView!
    private let progressBar = UIProgressView(progressViewStyle: .bar)
    private let splash = UIView()
    private let spinner = UIActivityIndicatorView(style: .large)
    private let offline = OfflineView()
    private var progressObs: NSKeyValueObservation?
    private var didFinishFirstLoad = false
    private var needsInitialSetup = false

    private static let bg = UIColor(red: 0.984, green: 0.965, blue: 0.953, alpha: 1)
    private static let brand = UIColor(red: 0.765, green: 0.255, blue: 0.165, alpha: 1)

    override var canBecomeFirstResponder: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.bg
        configureWebView()
        configureProgress()
        configureSplash()
        configureOffline()

        if AppConfig.currentServer == nil || !AppConfig.isCustomized {
            // 首次安装：先让用户确认地址，避免对着一个不存在的 IP 转圈。
            // 这里只做标记，present 要等到 viewDidAppear —— viewDidLoad 时视图还不在窗口上。
            needsInitialSetup = true
        } else {
            loadServer()
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
        if needsInitialSetup {
            needsInitialSetup = false
            presentSetup(force: true)
        }
    }

    /// WKWebView 里 env(safe-area-inset-*) 并不总是有值（灵动岛机型常见为 0），
    /// 所以由原生把 safeAreaInsets 写进页面的 --sat / --sab，CSS 直接用这两个变量。
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        syncSafeAreaInsets()
    }

    private func syncSafeAreaInsets() {
        guard webView != nil else { return }
        let top = max(0, view.safeAreaInsets.top)
        let bottom = max(0, view.safeAreaInsets.bottom)
        // 保留一位小数，避免 59.0000001 之类
        let js = """
        (function(){var s=document.documentElement.style;
        s.setProperty('--sat','\(String(format: "%.1f", top))px');
        s.setProperty('--sab','\(String(format: "%.1f", bottom))px');})();
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - 子视图

    private func configureWebView() {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true

        webView = WKWebView(frame: .zero, configuration: cfg)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsLinkPreview = false
        webView.backgroundColor = Self.bg
        webView.isOpaque = false
        // 页面自己处理刘海：CSS 用 --sat/--sab（原生注入，兜底 env()），WebView 不再二次内缩
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.backgroundColor = Self.bg
        // 固定比例：关闭 WKWebView 的捏合缩放（与网页 viewport / touch-action 双保险）
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        webView.scrollView.bouncesZoom = false
        webView.scrollView.minimumZoomScale = 1
        webView.scrollView.maximumZoomScale = 1

        let refresh = UIRefreshControl()
        refresh.tintColor = Self.brand
        refresh.addTarget(self, action: #selector(handleRefresh), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    private func configureProgress() {
        progressBar.translatesAutoresizingMaskIntoConstraints = false
        progressBar.progressTintColor = Self.brand
        progressBar.trackTintColor = .clear
        progressBar.progress = 0
        view.addSubview(progressBar)
        NSLayoutConstraint.activate([
            progressBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progressBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            progressBar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            progressBar.heightAnchor.constraint(equalToConstant: 2)
        ])
    }

    private func configureSplash() {
        splash.translatesAutoresizingMaskIntoConstraints = false
        splash.backgroundColor = Self.bg

        let mark = UIView()
        mark.translatesAutoresizingMaskIntoConstraints = false
        mark.backgroundColor = Self.brand
        mark.layer.cornerRadius = 26
        mark.layer.cornerCurve = .continuous

        let glyph = UILabel()
        glyph.translatesAutoresizingMaskIntoConstraints = false
        glyph.text = "资"
        glyph.textColor = .white
        glyph.font = .systemFont(ofSize: 40, weight: .semibold)
        glyph.textAlignment = .center

        let title = UILabel()
        title.translatesAutoresizingMaskIntoConstraints = false
        title.text = "个人资金台账"
        title.textColor = UIColor(white: 0.28, alpha: 1)
        title.font = .systemFont(ofSize: 17, weight: .medium)

        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.color = UIColor(white: 0.62, alpha: 1)
        spinner.hidesWhenStopped = false
        spinner.startAnimating()

        mark.addSubview(glyph)
        splash.addSubview(mark)
        splash.addSubview(title)
        splash.addSubview(spinner)
        view.addSubview(splash)

        NSLayoutConstraint.activate([
            splash.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            splash.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            splash.topAnchor.constraint(equalTo: view.topAnchor),
            splash.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            mark.widthAnchor.constraint(equalToConstant: 84),
            mark.heightAnchor.constraint(equalToConstant: 84),
            mark.centerXAnchor.constraint(equalTo: splash.centerXAnchor),
            mark.centerYAnchor.constraint(equalTo: splash.centerYAnchor, constant: -50),

            glyph.centerXAnchor.constraint(equalTo: mark.centerXAnchor),
            glyph.centerYAnchor.constraint(equalTo: mark.centerYAnchor),

            title.centerXAnchor.constraint(equalTo: splash.centerXAnchor),
            title.topAnchor.constraint(equalTo: mark.bottomAnchor, constant: 18),

            spinner.centerXAnchor.constraint(equalTo: splash.centerXAnchor),
            spinner.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 18)
        ])
    }

    private func configureOffline() {
        offline.translatesAutoresizingMaskIntoConstraints = false
        offline.isHidden = true
        offline.onRetry = { [weak self] in self?.loadServer() }
        offline.onChangeServer = { [weak self] in self?.presentSetup(force: false) }
        view.addSubview(offline)
        NSLayoutConstraint.activate([
            offline.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            offline.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            offline.topAnchor.constraint(equalTo: view.topAnchor),
            offline.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    // MARK: - 加载

    private func loadServer() {
        guard let url = AppConfig.currentServer else {
            presentSetup(force: true)
            return
        }
        offline.isHidden = true
        splash.isHidden = false
        spinner.startAnimating()
        progressBar.progress = 0

        var request = URLRequest(url: url)
        request.timeoutInterval = 12
        request.cachePolicy = .useProtocolCachePolicy
        webView.load(request)
        observeProgress()
    }

    private func observeProgress() {
        progressObs = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] web, _ in
            guard let self = self else { return }
            let value = Float(web.estimatedProgress)
            self.progressBar.setProgress(value, animated: true)
            self.progressBar.isHidden = value >= 1
        }
    }

    @objc private func handleRefresh() {
        if offline.isHidden {
            webView.reload()
        } else {
            loadServer()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            self?.webView.scrollView.refreshControl?.endRefreshing()
        }
    }

    private func showOffline(_ error: Error) {
        spinner.stopAnimating()
        splash.isHidden = true
        progressBar.isHidden = true
        offline.configure(server: AppConfig.currentServer, error: error)
        offline.isHidden = false
    }

    private func hideOverlays() {
        didFinishFirstLoad = true
        spinner.stopAnimating()
        UIView.animate(withDuration: 0.18, animations: {
            self.splash.alpha = 0
            self.offline.alpha = 0
        }, completion: { _ in
            self.splash.isHidden = true
            self.offline.isHidden = true
            self.splash.alpha = 1
            self.offline.alpha = 1
        })
    }

    // MARK: - 地址设置

    private func presentSetup(force: Bool) {
        let setup = ServerSetupViewController()
        setup.currentServer = AppConfig.currentServer
        setup.canCancel = !force && AppConfig.isCustomized
        let nav = UINavigationController(rootViewController: setup)
        nav.modalPresentationStyle = UIModalPresentationStyle.formSheet
        setup.onSave = { [weak self, weak nav] url in
            AppConfig.save(server: url)
            nav?.dismiss(animated: true) {
                self?.didFinishFirstLoad = false
                self?.loadServer()
            }
        }
        setup.onCancel = { [weak nav] in nav?.dismiss(animated: true) }
        // 首次进入时不允许下滑关闭，必须先填个地址
        nav.isModalInPresentation = force
        present(nav, animated: true)
    }

    override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        guard motion == .motionShake, !(presentedViewController is UINavigationController) else { return }
        presentSetup(force: false)
    }
}

// MARK: - WKNavigationDelegate

extension RootViewController: WKNavigationDelegate {

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.scrollView.refreshControl?.endRefreshing()
        progressBar.progress = 1
        progressBar.isHidden = true
        // 每次新文档都要重新注入，再撤掉启动遮罩，避免看到顶栏先贴边再跳下来
        syncSafeAreaInsets()
        if !didFinishFirstLoad {
            hideOverlays()
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        webView.scrollView.refreshControl?.endRefreshing()
        if (error as NSError).code == NSURLErrorCancelled { return }
        showOffline(error)
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        webView.scrollView.refreshControl?.endRefreshing()
        if (error as NSError).code == NSURLErrorCancelled { return }
        showOffline(error)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else {
            decisionHandler(.allow)
            return
        }
        // 页面里出现 tel: / mailto: 之类交给系统，其它一律留在壳内
        if ["http", "https", "about", "blob", "data", "file"].contains(scheme) {
            decisionHandler(.allow)
        } else {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
        }
    }
}

// MARK: - WKUIDelegate

extension RootViewController: WKUIDelegate {

    /// 页面里的 window.open / target=_blank 一律在当前 WebView 打开，不弹白窗
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            webView.load(URLRequest(url: url))
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }
}
