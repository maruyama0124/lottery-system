// iOS アプリ (Capacitor) 内での LINE ログイン (D-079)
//
// アプリ内の WebView では LIFF のログインが LINE アプリを開けず、メールアドレスとパスワードの
// 画面になる。アプリ内ではネイティブの LineLogin プラグイン (mobile/plugins/line-login) を呼び、
// LINE アプリで認可して得た ID トークンを使う。Capacitor のブリッジはアプリが画面に注入するため、
// @capacitor/core は読み込まない。

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  nativePromise?: (plugin: string, method: string, options?: object) => Promise<unknown>;
}

function bridge(): CapacitorBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
}

/** iOS アプリの中で開かれているか */
export function isNativeApp(): boolean {
  const cap = bridge();
  return !!cap?.isNativePlatform?.() && cap.getPlatform?.() === "ios" && typeof cap.nativePromise === "function";
}

export class NativeLineUnavailableError extends Error {}

/**
 * LINE アプリで認可して ID トークンを受け取る。
 * プラグインを含まない古いアプリでは NativeLineUnavailableError を投げる（呼び出し側は LIFF に戻す）。
 */
export async function nativeLineIdToken(): Promise<string> {
  const cap = bridge();
  if (!cap?.nativePromise) throw new NativeLineUnavailableError("LINE アプリでのログインに対応していません");
  try {
    const result = (await cap.nativePromise("LineLogin", "login", {})) as { idToken?: unknown };
    if (typeof result?.idToken !== "string" || !result.idToken) throw new Error("LINE の認証情報を取得できませんでした");
    return result.idToken;
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    if (code === "UNIMPLEMENTED" || code === "NOT_CONFIGURED") {
      throw new NativeLineUnavailableError("LINE アプリでのログインに対応していません");
    }
    const message = (err as { message?: unknown })?.message;
    throw new Error(typeof message === "string" && message ? message : "LINE でのログインに失敗しました");
  }
}
