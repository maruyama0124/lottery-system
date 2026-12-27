// Apple でサインイン (D-078) の BFF 共通処理。サーバー専用。
import type { NextResponse } from "next/server";

export const APPLE_AUTHORIZE_URL = "https://appleid.apple.com/auth/authorize";
/** state・nonce・登録待ちの Cookie は Apple 用の BFF ルートにだけ送る */
export const APPLE_COOKIE_PATH = "/api/auth/apple";
export const STATE_COOKIE = "apple_state";
export const NONCE_COOKIE = "apple_nonce";
export const PENDING_COOKIE = "apple_pending";
/** Apple の ID トークンの有効期限 (10分) に合わせる */
export const PENDING_MAX_AGE = 600;

export interface ApplePending {
  id_token: string;
  nonce: string;
  /** Apple が初回だけ返す氏名。登録フォームの初期値にだけ使い、保存しない */
  name?: string;
}

export function appleConfig(): { clientId: string; redirectUri: string } | null {
  const clientId = process.env.APPLE_CLIENT_ID;
  const redirectUri = process.env.APPLE_REDIRECT_URI;
  return clientId && redirectUri ? { clientId, redirectUri } : null;
}

export function encodePending(value: ApplePending): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function decodePending(raw: string | undefined): ApplePending | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return typeof value?.id_token === "string" && typeof value?.nonce === "string" ? value : null;
  } catch {
    return null;
  }
}

export function setAccessToken(res: NextResponse, token: { access_token: string; expires_in: number }) {
  res.cookies.set("access_token", token.access_token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: token.expires_in,
  });
}

export function clearAppleCookies(res: NextResponse, names: string[]) {
  for (const name of names) res.cookies.set(name, "", { path: APPLE_COOKIE_PATH, maxAge: 0 });
}

/**
 * Apple からのフォーム送信 (他サイトからの POST) への応答で、自サイトの画面へ移る。
 * サーバーのリダイレクトで移ると「他サイトから始まった遷移」になり、
 * SameSite=Strict のログイン Cookie が送られずログイン画面へ戻されるため、画面側で遷移させる。
 */
export function htmlRedirect(path: string): string {
  const target = JSON.stringify(path);
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><title>クエーさん</title>`
    + `<meta http-equiv="refresh" content="0;url=${path}"></head>`
    + `<body><p>移動しています…</p><script>location.replace(${target})</script></body></html>`;
}
