// Apple でサインインの開始 (D-078)
// state (なりすましたフォーム送信の防止) と nonce (ID トークンの使い回し防止) を発行して Cookie に保存し、
// Apple の認可画面へリダイレクトする。
import { NextResponse } from "next/server";
import {
  APPLE_AUTHORIZE_URL, APPLE_COOKIE_PATH, NONCE_COOKIE, PENDING_MAX_AGE, STATE_COOKIE, appleConfig,
} from "@/lib/auth/apple";

export async function GET(req: Request) {
  const config = appleConfig();
  if (!config) return NextResponse.redirect(new URL("/login?error=apple_unavailable", req.url));

  const state = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const url = new URL(APPLE_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    // form_post で ID トークンを直接受け取る。氏名は登録フォームの初期値にだけ使う（メールは求めない）
    response_type: "code id_token",
    response_mode: "form_post",
    scope: "name",
    state,
    nonce,
  }).toString();

  const res = NextResponse.redirect(url);
  // Apple からの POST は他サイトからの送信になるため SameSite=None (Secure 必須) にする
  const options = { httpOnly: true, secure: true, sameSite: "none" as const, path: APPLE_COOKIE_PATH, maxAge: PENDING_MAX_AGE };
  res.cookies.set(STATE_COOKIE, state, options);
  res.cookies.set(NONCE_COOKIE, nonce, options);
  return res;
}
