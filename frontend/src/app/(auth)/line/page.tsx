"use client";

// LINE ログインの入口 (D-021)
// LIFF の Endpoint URL にこのページを指定する。LINE アプリ内で開かれた場合は
// ログイン済みのため、画面を出さずにそのまま投票画面へ遷移する。
// iOS アプリ内では LIFF ではなくネイティブの LINE SDK で LINE アプリを開いて認可する (D-079)。
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/hooks/use-auth";
import { Quasar } from "@/components/quasar";
import { RegisterForm, type RegisterValues } from "@/components/auth/register-form";
import { isNativeApp, NativeLineUnavailableError, nativeLineIdToken } from "@/lib/native-line";
import type { UserProfile } from "@/types/api";

type Phase = "loading" | "register" | "error";
type LoginResponse = { registered: true; user: UserProfile } | { registered: false; display_name?: string };

// LINE の認可画面へ移れない場合（Endpoint URL と異なるドメインで開いたときなど）に、
// 読み込み中のまま止まらないよう、この時間で打ち切ってエラーを表示する
const LOGIN_TIMEOUT_MS = 10_000;

export default function LineLoginPage() {
  const router = useRouter();
  const { user, isLoading, acceptLogin } = useAuth();
  const [phase, setPhase] = useState<Phase>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);

  // ID トークンは登録時にも必要になるため保持する (再取得は不可)
  const idTokenRef = useRef<string | null>(null);
  const loginRequest = useRef<Promise<LoginResponse | null> | null>(null);

  const goHome = useCallback((profile: UserProfile) => {
    acceptLogin(profile);
    router.replace("/");
  }, [acceptLogin, router]);

  useEffect(() => {
    if (isLoading) return;
    if (user) { router.replace("/"); return; }
    let cancelled = false;
    // iOS アプリ内は LINE アプリでの認可を待つため、時間で打ち切らない (D-079)
    const native = isNativeApp();

    /** LIFF で ID トークンを得る。LINE の認可画面へ移動する場合は null */
    const liffIdToken = async (): Promise<string | null> => {
      const liffId = process.env.NEXT_PUBLIC_LIFF_ID;
      if (!liffId) {
        throw new Error("LIFF ID が設定されていません");
      }

      // SSR 時に window を参照して落ちるため、ブラウザ側でのみ読み込む
      const liff = (await import("@line/liff")).default;
      await liff.init({ liffId });

      if (!liff.isLoggedIn()) {
        // 外部ブラウザで開かれた場合はここで LINE の認可画面へ飛ぶ。
        // LINE アプリ内であればログイン済みのため、この分岐には入らない
        liff.login();
        return null;
      }

      const idToken = liff.getIDToken();
      if (!idToken) throw new Error("LINE の認証情報を取得できませんでした");
      return idToken;
    };

    /** iOS アプリ内は LINE アプリ経由 (D-079)。プラグインのない古いアプリは LIFF に戻す */
    const getIdToken = async (): Promise<string | null> => {
      if (!native) return liffIdToken();
      try {
        return await nativeLineIdToken();
      } catch (err) {
        if (err instanceof NativeLineUnavailableError) return liffIdToken();
        throw err;
      }
    };

    const login = async (): Promise<LoginResponse | null> => {
      const idToken = await getIdToken();
      if (!idToken) return null;
      idTokenRef.current = idToken;

      const res = await fetch("/api/auth/line", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_token: idToken }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message ?? "ログインに失敗しました");
      }

      return res.json();
    };
    const timer = window.setTimeout(() => {
      if (cancelled || native) return;
      setErrorMessage("LINE のログインを開始できませんでした");
      setPhase("error");
    }, LOGIN_TIMEOUT_MS);

    loginRequest.current ??= login();
    loginRequest.current.then((data) => {
      // data が null のときは LINE の画面へ移動中のため、タイマーは残す
      if (cancelled || !data) return;
      window.clearTimeout(timer);

      if (data.registered) { goHome(data.user); return; }
      setDisplayName(data.display_name ?? null);
      setPhase("register");
    }).catch((err) => {
      if (cancelled) return;
      window.clearTimeout(timer);
      setErrorMessage(err instanceof Error ? err.message : "ログインに失敗しました");
      setPhase("error");
    });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [goHome, isLoading, user, router]);

  const handleRegister = async (values: RegisterValues) => {
    const res = await fetch("/api/auth/line/register", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: idTokenRef.current, ...values }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error?.message ?? "登録に失敗しました");
    }
    goHome(await res.json());
  };

  if (phase === "loading") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-brand-50 px-6">
        <Quasar mood="wait" size={120} className="animate-pulse" />
        <p className="mt-4 text-sm font-semibold text-gray-500">読み込んでいます...</p>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-brand-50 px-6">
        <Quasar mood="sad" size={120} />
        <div className="mt-5 w-full rounded-3xl bg-white p-6 text-center shadow-sm">
          <p className="font-bold text-gray-800">{errorMessage}</p>
          <p className="mt-2 text-sm text-gray-500">
            LINE アプリから開き直すか、ログイン方法の選択からやり直してください
          </p>
          <Link href="/login" className="mt-4 inline-block text-sm font-bold text-brand-600 underline">
            ログイン方法の選択に戻る
          </Link>
        </div>
      </div>
    );
  }

  return <RegisterForm greetingName={displayName} onSubmit={handleRegister} />;
}
