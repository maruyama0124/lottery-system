// Apple でサインインの戻り先 (D-078)。Apple の設定の Return URL にこの URL を登録する。
// Apple はフォーム (form_post) で id_token・state・初回だけ氏名 (user) を送ってくる。
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { BACKEND_URL } from "@/lib/auth/dal";
import {
  APPLE_COOKIE_PATH, NONCE_COOKIE, PENDING_COOKIE, PENDING_MAX_AGE, STATE_COOKIE,
  clearAppleCookies, encodePending, htmlRedirect, setAccessToken,
} from "@/lib/auth/apple";

function page(path: string) {
  const res = new NextResponse(htmlRedirect(path), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
  clearAppleCookies(res, [STATE_COOKIE, NONCE_COOKIE]);
  return res;
}

/** Apple の user は {"name":{"firstName","lastName"}} の JSON。日本語の並び（姓 名）にする */
function nameFrom(raw: FormDataEntryValue | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const { firstName, lastName } = JSON.parse(raw)?.name ?? {};
    const name = [lastName, firstName].filter((v) => typeof v === "string" && v.trim()).join(" ");
    return name || undefined;
  } catch {
    return undefined;
  }
}

export async function POST(req: Request) {
  const form = await req.formData();
  if (form.get("error")) return page("/login?error=apple_cancelled");

  const store = await cookies();
  const state = form.get("state");
  const nonce = store.get(NONCE_COOKIE)?.value;
  const idToken = form.get("id_token");
  if (!state || state !== store.get(STATE_COOKIE)?.value || !nonce || typeof idToken !== "string") {
    return page("/login?error=apple_failed");
  }

  const res = await fetch(`${BACKEND_URL}/api/v1/auth/apple/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id_token: idToken, nonce }),
    cache: "no-store",
  });
  if (!res.ok) return page("/login?error=apple_failed");
  const data = await res.json(); // { registered, token, display_name }

  if (data.registered) {
    const out = page("/");
    setAccessToken(out, data.token);
    return out;
  }
  // 未登録: 登録フォームの送信まで ID トークンを預かる。画面の JavaScript からは読めない Cookie に置く
  const out = page("/apple/register");
  out.cookies.set(PENDING_COOKIE, encodePending({ id_token: idToken, nonce, name: nameFrom(form.get("user")) }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: APPLE_COOKIE_PATH,
    maxAge: PENDING_MAX_AGE,
  });
  return out;
}
