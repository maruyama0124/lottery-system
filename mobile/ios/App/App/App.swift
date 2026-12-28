import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            // 上端は時計・電池の表示（ステータスバー）の下から画面を始める。全面に広げると Web 画面の上部が
            // ステータスバーと重なって操作しにくいため。下端は下部メニューを画面の端まで出すため広げたままにする
            CapacitorView()
                .ignoresSafeArea(edges: .bottom)
                .background(Color.white)
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
