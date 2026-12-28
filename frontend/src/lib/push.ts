// 通知 (D-086) — iOS アプリは APNs、ブラウザは Web Push で受け取る。
//
// iOS アプリでは Capacitor の PushNotifications プラグインをブリッジ経由で呼ぶ（native-line.ts と同じく
// @capacitor/core は読み込まない）。ブラウザでは Service Worker (public/sw.js) で購読する。
// LINE アプリ内のブラウザは通知に対応しない。iPhone の Safari もホーム画面のアプリにしていないため対象外。
import { apiClient } from "@/lib/api-client";
import { isNativeApp } from "@/lib/native-line";

export type PushState = "loading" | "on" | "off" | "denied" | "line" | "unsupported";
export type OpenMode = "ios_app" | "standalone" | "browser" | "line";

const NATIVE_TOKEN_KEY = "lottery:push:apns-token";
const PLUGIN = "PushNotifications";

interface Bridge {
  nativePromise: (plugin: string, method: string, options?: object) => Promise<unknown>;
  addListener: (plugin: string, event: string, callback: (data: unknown) => void) => { remove: () => Promise<void> };
}

function bridge(): Bridge {
  return (window as unknown as { Capacitor: Bridge }).Capacitor;
}

export function isLineBrowser(): boolean {
  return typeof navigator !== "undefined" && / Line\//i.test(navigator.userAgent);
}

export function openMode(): OpenMode {
  if (isNativeApp()) return "ios_app";
  if (isLineBrowser()) return "line";
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  return standalone ? "standalone" : "browser";
}

function webPlatform(): "ios" | "android" | "desktop" {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  return "desktop";
}

function webPushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function readToken(): string | null {
  try { return localStorage.getItem(NATIVE_TOKEN_KEY); } catch { return null; }
}

function writeToken(token: string | null) {
  try {
    if (token) localStorage.setItem(NATIVE_TOKEN_KEY, token);
    else localStorage.removeItem(NATIVE_TOKEN_KEY);
  } catch { /* 端末に保存できなくても登録自体は済んでいる */ }
}

// ---------- iOS アプリ ----------

async function nativePermission(request: boolean): Promise<string> {
  const result = (await bridge().nativePromise(PLUGIN, request ? "requestPermissions" : "checkPermissions", {})) as {
    receive?: string;
  };
  return result?.receive ?? "prompt";
}

/** APNs のデバイストークンを受け取る。registration イベントを先に待ち受けてから register を呼ぶ */
function nativeDeviceToken(): Promise<string> {
  const listeners: { remove: () => Promise<void> }[] = [];
  const token = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("通知の登録が完了しませんでした")), 15000);
    const done = (fn: () => void) => { clearTimeout(timer); fn(); };
    listeners.push(bridge().addListener(PLUGIN, "registration", (data) => {
      const value = (data as { value?: unknown })?.value;
      done(() => (typeof value === "string" && value ? resolve(value) : reject(new Error("通知の登録が完了しませんでした"))));
    }));
    listeners.push(bridge().addListener(PLUGIN, "registrationError", () => {
      done(() => reject(new Error("通知の登録に失敗しました")));
    }));
    bridge().nativePromise(PLUGIN, "register", {}).catch((err) => done(() => reject(err)));
  });
  // 登録のたびに待ち受けが増えないよう、結果が出たら外す
  return token.finally(() => { for (const l of listeners) void l.remove(); });
}

async function registerNative(): Promise<void> {
  const token = await nativeDeviceToken();
  await apiClient.put("/v1/users/me/push-subscription", { channel: "apns", token, platform: "ios" });
  writeToken(token);
}

// ---------- ブラウザ ----------

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function webRegistration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration("/")) ?? navigator.serviceWorker.register("/sw.js");
}

async function vapidKey(): Promise<string | null> {
  const config = await apiClient.get<{ vapid_public_key: string | null }>("/v1/push/config");
  return config.vapid_public_key;
}

async function saveWebSubscription(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  await apiClient.put("/v1/users/me/push-subscription", {
    channel: "webpush",
    token: sub.endpoint,
    p256dh: json.keys?.p256dh,
    auth: json.keys?.auth,
    platform: webPlatform(),
  });
}

// ---------- 画面から使う操作 ----------

/** この端末で通知を受け取っているか */
export async function getPushState(): Promise<PushState> {
  if (isNativeApp()) {
    const permission = await nativePermission(false).catch(() => "unsupported");
    if (permission === "unsupported") return "unsupported";
    if (permission === "denied") return "denied";
    return permission === "granted" && readToken() ? "on" : "off";
  }
  if (isLineBrowser()) return "line";
  if (!webPushSupported() || !(await vapidKey().catch(() => null))) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

/** 通知を受け取る。許可を求めるため、ボタンを押した操作の中で呼ぶ */
export async function enablePush(): Promise<PushState> {
  if (isNativeApp()) {
    const permission = await nativePermission(true);
    if (permission !== "granted") return "denied";
    await registerNative();
    return "on";
  }
  const key = await vapidKey();
  if (!key) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const reg = await webRegistration();
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(key) }));
  await saveWebSubscription(sub);
  return "on";
}

/** この端末への通知を止める。ログアウトのときにも呼ぶ（端末を別の人が使う場合に備える） */
export async function disablePush(): Promise<void> {
  if (isNativeApp()) {
    const token = readToken();
    if (token) await apiClient.post("/v1/users/me/push-subscription/delete", { token });
    writeToken(null);
    return;
  }
  if (!webPushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await apiClient.post("/v1/users/me/push-subscription/delete", { token: sub.endpoint });
  await sub.unsubscribe();
}

/**
 * アプリを開いたときに呼ぶ。開いた方法を記録し、通知を受け取っている端末は登録を最新にする
 * （APNs のトークンやブラウザの購読は、OS やブラウザの都合で変わることがあるため）。
 */
export async function reportOpen(): Promise<void> {
  await apiClient.post("/v1/users/me/open", { mode: openMode() });
  if (isNativeApp()) {
    if (readToken() && (await nativePermission(false)) === "granted") await registerNative();
    return;
  }
  if (!webPushSupported() || isLineBrowser() || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await saveWebSubscription(sub);
}
