import type { CapacitorConfig } from "@capacitor/cli";

// 本番の Web 画面 (Vercel) をアプリ内に表示する構成。画面のビルド成果物は同梱しない。
// www/ は読み込み失敗時の表示だけに使う。
const config: CapacitorConfig = {
  // Apple Developer に登録済みの Bundle ID。Capacitor はハイフン入りを cap add ios の時だけ拒否するため、
  // 生成後に Xcode プロジェクトと合わせて書き換えた (D-075)。iOS を作り直す場合は一時的にハイフンを外して生成する
  appId: "com.ryoyamaruyama.lottery-system",
  appName: "クエーさん",
  webDir: "www",
  plugins: {
    // LINE アプリ経由のログイン (D-079)。LINE ログインのチャネルID（公開情報）
    LineLogin: { channelId: "2010994046" },
    // 通知 (D-086)。アプリを開いている間に届いた通知もバナーと音で表示する
    PushNotifications: { presentationOptions: ["banner", "sound", "list"] },
  },
  server: {
    url: "https://lottery-system-blond.vercel.app",
    errorPath: "index.html",
    // LINE ログインの画面をアプリ内で開くため。ここにないドメインへの遷移は Safari に出る
    allowNavigation: ["access.line.me", "liff.line.me", "*.line.me", "appleid.apple.com"],
  },
};

export default config;
