import Foundation

/// 服务器地址的持久化与规范化。
///
/// 台账的数据在后端 MySQL 上，壳只负责把页面装进一个全屏 WebView，
/// 因此 App 里唯一需要配置的就是「服务地址」。地址存在 UserDefaults，
/// 换 Wi-Fi、换了电脑 IP 之后，摇一摇就能改。
enum AppConfig {

    /// 首次安装后的默认地址：当前对外发布的台账服务地址。
    /// 用户可在设置页改（摇一摇或加载失败页），这里只是省去手输。
    static let defaultServer = "https://ledger.example.com:9443/xfbiderjc"

    private static let serverKey = "ledger.server.url"

    /// 当前生效的地址；没配置过就返回默认值。
    static var currentServer: URL? {
        let raw = UserDefaults.standard.string(forKey: serverKey) ?? defaultServer
        return normalize(raw)
    }

    static var isCustomized: Bool {
        guard let saved = UserDefaults.standard.string(forKey: serverKey) else { return false }
        return !saved.isEmpty
    }

    static func save(server: URL) {
        UserDefaults.standard.set(server.absoluteString, forKey: serverKey)
    }

    static func resetToDefault() {
        UserDefaults.standard.removeObject(forKey: serverKey)
    }

    /// 把用户输入整理成合法 URL：
    /// - 去空白
    /// - 没写协议就补 http://
    /// - 去掉尾部多余的 /
    /// - 必须有 host
    static func normalize(_ raw: String) -> URL? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // 干掉全角空格与零宽字符，手机上粘贴很容易带进来
        text = text.replacingOccurrences(of: "\u{3000}", with: " ")
        text = text.replacingOccurrences(of: "\u{200B}", with: "")
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }

        let lower = text.lowercased()
        if !lower.hasPrefix("http://") && !lower.hasPrefix("https://") {
            text = "http://" + text
        }
        while text.hasSuffix("/") {
            text.removeLast()
        }
        guard let url = URL(string: text), let host = url.host, !host.isEmpty else { return nil }
        return url
    }

    /// 给设置页用的「去掉协议」显示形式，例如 ledger.example.com:9443/xfbiderjc
    static func displayText(for url: URL?) -> String {
        guard let url = url else { return "" }
        var text = url.absoluteString
        for prefix in ["http://", "https://"] where text.lowercased().hasPrefix(prefix) {
            text = String(text.dropFirst(prefix.count))
            break
        }
        return text
    }
}
