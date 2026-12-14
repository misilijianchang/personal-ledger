import UIKit

/// 连不上服务器时的兜底页。
/// 用户最常遇到的情况是：电脑上的服务没起，或者手机换了个 Wi-Fi、IP 变了。
final class OfflineView: UIView {

    var onRetry: (() -> Void)?
    var onChangeServer: (() -> Void)?

    private let iconView = UIImageView()
    private let titleLabel = UILabel()
    private let detailLabel = UILabel()
    private let addressLabel = UILabel()
    private let hintLabel = UILabel()
    private let retryButton = UIButton(type: .system)
    private let changeButton = UIButton(type: .system)

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(red: 0.984, green: 0.965, blue: 0.953, alpha: 1)
        build()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func build() {
        iconView.translatesAutoresizingMaskIntoConstraints = false
        iconView.image = UIImage(systemName: "wifi.slash")
        iconView.tintColor = UIColor(white: 0.66, alpha: 1)
        iconView.contentMode = .scaleAspectFit

        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.text = "连不上服务器"
        titleLabel.font = .systemFont(ofSize: 19, weight: .semibold)
        titleLabel.textColor = UIColor(white: 0.22, alpha: 1)
        titleLabel.textAlignment = .center

        detailLabel.translatesAutoresizingMaskIntoConstraints = false
        detailLabel.font = .systemFont(ofSize: 14)
        detailLabel.textColor = UIColor(white: 0.45, alpha: 1)
        detailLabel.textAlignment = .center
        detailLabel.numberOfLines = 0

        addressLabel.translatesAutoresizingMaskIntoConstraints = false
        addressLabel.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        addressLabel.textColor = UIColor(red: 0.66, green: 0.28, blue: 0.17, alpha: 1)
        addressLabel.textAlignment = .center
        addressLabel.numberOfLines = 0

        hintLabel.translatesAutoresizingMaskIntoConstraints = false
        hintLabel.font = .systemFont(ofSize: 12.5)
        hintLabel.textColor = UIColor(white: 0.6, alpha: 1)
        hintLabel.textAlignment = .center
        hintLabel.numberOfLines = 0
        hintLabel.text = "请确认电脑上的服务已启动（npm run dev），\n且手机与电脑连接的是同一个 Wi-Fi。"

        stylePrimary(retryButton, title: "重新加载")
        retryButton.addTarget(self, action: #selector(tapRetry), for: .touchUpInside)

        styleSecondary(changeButton, title: "修改服务器地址")
        changeButton.addTarget(self, action: #selector(tapChange), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [
            iconView, titleLabel, detailLabel, addressLabel, hintLabel, retryButton, changeButton
        ])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = 14
        stack.setCustomSpacing(8, after: titleLabel)
        stack.setCustomSpacing(6, after: addressLabel)
        stack.setCustomSpacing(22, after: hintLabel)
        stack.setCustomSpacing(10, after: retryButton)
        addSubview(stack)

        NSLayoutConstraint.activate([
            iconView.heightAnchor.constraint(equalToConstant: 44),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 34),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -34),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -20),
            retryButton.heightAnchor.constraint(equalToConstant: 46),
            changeButton.heightAnchor.constraint(equalToConstant: 44)
        ])
    }

    private func stylePrimary(_ button: UIButton, title: String) {
        button.translatesAutoresizingMaskIntoConstraints = false
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 16, weight: .semibold)
        button.backgroundColor = UIColor(red: 0.765, green: 0.255, blue: 0.165, alpha: 1)
        button.layer.cornerRadius = 12
        button.layer.cornerCurve = .continuous
    }

    private func styleSecondary(_ button: UIButton, title: String) {
        button.translatesAutoresizingMaskIntoConstraints = false
        button.setTitle(title, for: .normal)
        button.setTitleColor(UIColor(white: 0.4, alpha: 1), for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 15)
        button.backgroundColor = .clear
    }

    func configure(server: URL?, error: Error) {
        let code = (error as NSError).code
        detailLabel.text = Self.reasonText(code: code, error: error)
        addressLabel.text = server?.absoluteString ?? "（未设置地址）"
    }

    private static func reasonText(code: Int, error: Error) -> String {
        switch code {
        case NSURLErrorTimedOut:
            return "连接超时，服务器没有响应。"
        case NSURLErrorCannotConnectToHost:
            return "地址能解析，但端口上没有服务。"
        case NSURLErrorCannotFindHost:
            return "找不到这台主机，检查地址是否写错。"
        case NSURLErrorNotConnectedToInternet:
            return "手机当前没有网络。"
        case NSURLErrorAppTransportSecurityRequiresSecureConnection:
            return "被系统安全策略拦截。"
        default:
            return error.localizedDescription
        }
    }

    @objc private func tapRetry() { onRetry?() }
    @objc private func tapChange() { onChangeServer?() }
}
