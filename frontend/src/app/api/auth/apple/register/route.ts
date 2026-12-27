// Apple での初回登録 (D-078)
// GET: 登録待ちかどうかと、名前欄の初期値を返す。POST: 預かった ID トークンで登録してログイン状態にする。
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { BACKEND_URL } from "@/lib/auth/dal";
import { PENDING_COOKIE, clearAppleCookies, decodePending, setAccessToken } from "@/lib/auth/apple";

const EXPIRED = { error: { code: "APPLE_EXPIRED", message: "時間が経ったため登録を続けられません。もう一度 Apple でサインインしてください" } };

export async function GET() {
  const pending = decodePending((await cookies()).get(PENDING_COOKIE)?.value);
  if (!pending) return NextResponse.json(EXPIRED, { status: 401 });
  return NextResponse.json({ name: pending.name ?? "" }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request) {
  const pending = decodePending((await cookies()).get(PENDING_COOKIE)?.value);
  if (!pending) return NextResponse.json(EXPIRED, { status: 401 });
  const values = await req.json();

  const res = await fetch(`${BACKEND_URL}/api/v1/auth/apple/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: values?.name, grade: values?.grade, gender: values?.gender, is_manager: values?.is_manager,
      id_token: pending.id_token, nonce: pending.nonce,
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    const err = res.status === 401 ? EXPIRED : await res
      .json()
      .catch(() => ({ error: { code: "VALIDATION_ERROR", message: "登録に失敗しました" } }));
    return NextResponse.json(err, { status: res.status });
  }
  const token = await res.json();

  const meRes = await fetch(`${BACKEND_URL}/api/v1/users/me`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
    cache: "no-store",
  });
  if (!meRes.ok) return NextResponse.json({ error: { message: "ユーザー情報を取得できませんでした" } }, { status: meRes.status });

  const out = NextResponse.json(await meRes.json(), { headers: { "Cache-Control": "private, no-store" } });
  setAccessToken(out, token);
  clearAppleCookies(out, [PENDING_COOKIE]);
  return out;
}
