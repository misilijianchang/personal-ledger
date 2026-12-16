import UIKit

/// 服务器地址设置页。
/// 只有一项必填内容，所以不做复杂表单：一段说明 + 一个输入框 + 一个主按钮。
final class ServerSetupViewController: UIViewController {

    var currentServer: URL?
    var canCancel: Bool = true
    var onSave: ((URL) -> Void)?
    var onCancel: (() -> Void)?

    private let scroll = UIScrollView()
    private let content = UIStackView()
    private let field = UITextField()
    private let errorLabel = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground
        navigationItem.title = "服务器地址"
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: "连接", style: .done, target: self, action: #selector(save)
        )
        if canCancel {
            navigationItem.leftBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .cancel, target: self, action: #selector(cancel)
            )
        }

        buildLayout()
        field.text = AppConfig.displayText(for: currentServer ?? AppConfig.normalize(AppConfig.defaultServer))
        registerKeyboard()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        field.becomeFirstResponder()
    }

    // MARK: - 布局

    private func buildLayout() {
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)

        content.translatesAutoresizingMaskIntoConstraints = false
        content.axis = .vertical
        content.spacing = 16
        scroll.addSubview(content)

        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            content.leadingAnchor.constraint(equalTo: scroll.leadingAnchor, constant: 20),
            content.trailingAnchor.constraint(equalTo: scroll.trailingAnchor, constant: -20),
            content.topAnchor.constraint(equalTo: scroll.topAnchor, constant: 20),
            content.bottomAnchor.constraint(equalTo: scroll.bottomAnchor, constant: -28)
        ])

        content.addArrangedSubview(makeCaption("填写运行台账服务的那台电脑的地址。手机需要和电脑连在同一个 Wi-Fi 下。"))
        content.addArrangedSubview(makeFieldCard())
        content.addArrangedSubview(makeHelpCard())
        content.addArrangedSubview(makeRestoreButton())
    }

    private func makeCaption(_ text: String) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = .systemFont(ofSize: 13.5)
        label.textColor = .secondaryLabel
        label.numberOfLines = 0
        return label
    }

    private func makeCard() -> UIView {
        let card = UIView()
        card.backgroundColor = .secondarySystemGroupedBackground
        card.layer.cornerRadius = 12
        card.layer.cornerCurve = .continuous
        return card
    }

    private func makeFieldCard() -> UIView {
        let card = makeCard()
        card.translatesAutoresizingMaskIntoConstraints = false

        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.text = "地址"
        label.font = .systemFont(ofSize: 13, weight: .medium)
        label.textColor = .secondaryLabel

        field.translatesAutoresizingMaskIntoConstraints = false
        field.font = .monospacedSystemFont(ofSize: 16, weight: .regular)
        field.textColor = .label
        field.borderStyle = .roundedRect
        field.keyboardType = .URL
        field.returnKeyType = .go
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        field.smartQuotesType = .no
        field.smartDashesType = .no
        field.clearButtonMode = .whileEditing
        field.textContentType = .URL
        field.placeholder = "ledger.example.com:9443/xfbiderjc"
        field.delegate = self
        field.addTarget(self, action: #selector(editingChanged), for: .editingChanged)

        errorLabel.translatesAutoresizingMaskIntoConstraints = false
        errorLabel.font = .systemFont(ofSize: 12.5)
        errorLabel.textColor = .systemRed
        errorLabel.numberOfLines = 0
        errorLabel.isHidden = true

        card.addSubview(label)
        card.addSubview(field)
        card.addSubview(errorLabel)

        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            label.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            label.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),

            field.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            field.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            field.topAnchor.constraint(equalTo: label.bottomAnchor, constant: 8),
            field.heightAnchor.constraint(equalToConstant: 42),

            errorLabel.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            errorLabel.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            errorLabel.topAnchor.constraint(equalTo: field.bottomAnchor, constant: 8),
            errorLabel.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12)
        ])
        return card
    }

    private func makeHelpCard() -> UIView {
        let card = makeCard()
        card.translatesAutoresizingMaskIntoConstraints = false

        let title = UILabel()
        title.translatesAutoresizingMaskIntoConstraints = false
        title.text = "地址从哪里来"
        title.font = .systemFont(ofSize: 13, weight: .medium)
        title.textColor = .secondaryLabel

        let body = UILabel()
        body.translatesAutoresizingMaskIntoConstraints = false
        body.font = .systemFont(ofSize: 13)
        body.textColor = .secondaryLabel
        body.numberOfLines = 0

        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 5
        body.attributedText = NSAttributedString(
            string: """
            填写台账服务的访问地址，例如 https://ledger.example.com:9443/xfbiderjc（默认已填好，一般无需修改；也可以填局域网地址）。

            App 里会记下这个地址，下次直接进入；如果服务器地址变化，在页面里摇一摇手机可以重新设置。
            """,
            attributes: [
                .font: UIFont.systemFont(ofSize: 13),
                .foregroundColor: UIColor.secondaryLabel,
                .paragraphStyle: paragraph
            ]
        )

        card.addSubview(title)
        card.addSubview(body)
        NSLayoutConstraint.activate([
            title.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            title.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            title.topAnchor.constraint(equalTo: card.topAnchor, constant: 12),

            body.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 14),
            body.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -14),
            body.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 8),
            body.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -14)
        ])
        return card
    }

    private func makeRestoreButton() -> UIButton {
        let button = UIButton(type: .system)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.setTitle("恢复默认地址", for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 14)
        button.setTitleColor(.secondaryLabel, for: .normal)
        button.addTarget(self, action: #selector(restoreDefault), for: .touchUpInside)
        button.heightAnchor.constraint(equalToConstant: 38).isActive = true
        return button
    }

    // MARK: - 键盘

    private func registerKeyboard() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(keyboardChanged(_:)),
            name: UIResponder.keyboardWillChangeFrameNotification, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(keyboardChanged(_:)),
            name: UIResponder.keyboardWillHideNotification, object: nil
        )
    }

    @objc private func keyboardChanged(_ note: Notification) {
        guard let info = note.userInfo,
              let frameValue = info[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue else {
            scroll.contentInset.bottom = 0
            return
        }
        let screen = view.window?.bounds ?? UIScreen.main.bounds
        let keyboardFrame = view.convert(frameValue.cgRectValue, from: nil)
        let overlap = max(0, screen.maxY - keyboardFrame.minY)
        var inset = scroll.contentInset
        inset.bottom = overlap > 0 ? overlap + 16 : 0
        scroll.contentInset = inset
        scroll.verticalScrollIndicatorInsets = inset
    }

    // MARK: - 动作

    @objc private func save() {
        let raw = field.text ?? ""
        guard let url = AppConfig.normalize(raw) else {
            showError("地址格式不对，应形如 ledger.example.com:9443/xfbiderjc")
            return
        }
        guard let host = url.host, host != "127.0.0.1", host != "localhost" else {
            showError("手机上的 127.0.0.1 指的是手机自己，请填电脑的局域网地址")
            return
        }
        errorLabel.isHidden = true
        field.resignFirstResponder()
        onSave?(url)
    }

    @objc private func cancel() {
        field.resignFirstResponder()
        onCancel?()
    }

    @objc private func restoreDefault() {
        AppConfig.resetToDefault()
        field.text = AppConfig.displayText(for: AppConfig.normalize(AppConfig.defaultServer))
        errorLabel.isHidden = true
    }

    @objc private func editingChanged() {
        if !errorLabel.isHidden { errorLabel.isHidden = true }
    }

    private func showError(_ text: String) {
        errorLabel.text = text
        errorLabel.isHidden = false
        UINotificationFeedbackGenerator().notificationOccurred(.warning)
        field.becomeFirstResponder()
    }
}

extension ServerSetupViewController: UITextFieldDelegate {
    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        save()
        return true
    }
}
