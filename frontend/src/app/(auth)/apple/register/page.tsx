"use client";

// Apple での初回登録 (D-078)。Apple でサインインした後、未登録の場合にここへ来る。
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Quasar } from "@/components/quasar";
import { RegisterForm, type RegisterValues } from "@/components/auth/register-form";
import { useAuth } from "@/hooks/use-auth";

type State = { phase: "loading" } | { phase: "form"; name: string } | { phase: "expired"; message: string };

export default function AppleRegisterPage() {
  const router = useRouter();
  const { acceptLogin } = useAuth();
  const [state, setState] = useState<State>({ phase: "loading" });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/apple/register", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        setState(res.ok
          ? { phase: "form", name: body?.name ?? "" }
          : { phase: "expired", message: body?.error?.message ?? "もう一度 Apple でサインインしてください" });
      })
      .catch(() => { if (!cancelled) setState({ phase: "expired", message: "通信に失敗しました。もう一度お試しください" }); });
    return () => { cancelled = true; };
  }, []);

  const register = async (values: RegisterValues) => {
    const res = await fetch("/api/auth/apple/register", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) { setState({ phase: "expired", message: body?.error?.message ?? "もう一度 Apple でサインインしてください" }); return; }
      throw new Error(body?.error?.message ?? "登録に失敗しました");
    }
    acceptLogin(body);
    router.replace("/");
  };

  if (state.phase === "loading") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-brand-50 px-6">
        <Quasar mood="wait" size={120} className="animate-pulse" />
        <p className="mt-4 text-sm font-semibold text-gray-500">読み込んでいます...</p>
      </div>
    );
  }
  if (state.phase === "expired") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-brand-50 px-6">
        <Quasar mood="sad" size={120} />
        <div className="mt-5 w-full rounded-3xl bg-white p-6 text-center shadow-sm">
          <p className="font-bold text-gray-800">{state.message}</p>
          <Link href="/login" className="mt-4 inline-block text-sm font-bold text-brand-600 underline">
            ログイン方法の選択に戻る
          </Link>
        </div>
      </div>
    );
  }
  return <RegisterForm initialName={state.name} onSubmit={register} />;
}
