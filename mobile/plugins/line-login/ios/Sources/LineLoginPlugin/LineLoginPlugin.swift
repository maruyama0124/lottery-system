// LINE アプリ経由のログイン (D-079)
//
// アプリ内の WebView では LINE アプリへのリンクが働かず、Web の LINE ログインは
// メールアドレスとパスワードの画面になる。そこで LINE SDK for iOS で LINE アプリを開き、
// 戻ってきたときの ID トークンを Web 画面に返す。ID トークンの検証は Web と同じく
// バックエンドの POST /auth/line/login が LINE に問い合わせて行う。
import Foundation
import UIKit
import Capacitor
import LineSDK

@objc(LineLoginPlugin)
public class LineLoginPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LineLoginPlugin"
    public let jsName = "LineLogin"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "login", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        // チャネルIDは capacitor.config.ts の plugins.LineLogin.channelId（公開情報）
        let channelID = getConfig().getString("channelId") ?? ""
        DispatchQueue.main.async {
            if !channelID.isEmpty && !LoginManager.shared.isSetupFinished {
                LoginManager.shared.setup(channelID: channelID, universalLinkURL: nil)
            }
        }
        // LINE アプリから line3rdp.<Bundle ID>:// で戻ってきた URL を LINE SDK に渡す
        NotificationCenter.default.addObserver(
            self, selector: #selector(handleOpenURL(_:)), name: .capacitorOpenURL, object: nil)
    }

    @objc private func handleOpenURL(_ notification: Notification) {
        guard let object = notification.object as? [String: Any], let url = object["url"] as? URL else { return }
        DispatchQueue.main.async {
            _ = LoginManager.shared.application(UIApplication.shared, open: url)
        }
    }

    @objc func login(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard LoginManager.shared.isSetupFinished else {
                call.reject("LINE ログインが設定されていません", "NOT_CONFIGURED")
                return
            }
            var parameters = LoginManager.Parameters()
            // 前回の LINE のログイン状態に関係なく、毎回 LINE アプリで認可してもらう
            parameters.allowRecreatingLoginProcess = true
            LoginManager.shared.login(
                permissions: [.profile, .openID],
                in: self.bridge?.viewController,
                parameters: parameters
            ) { result in
                switch result {
                case .success(let loginResult):
                    guard let idToken = loginResult.accessToken.IDTokenRaw else {
                        call.reject("LINE の認証情報を取得できませんでした", "NO_ID_TOKEN")
                        return
                    }
                    call.resolve(["idToken": idToken])
                case .failure(let error):
                    if error.isUserCancelled {
                        call.reject("LINE でのログインを中止しました", "CANCELLED")
                    } else {
                        call.reject("LINE でのログインに失敗しました", "FAILED", error)
                    }
                }
            }
        }
    }
}
