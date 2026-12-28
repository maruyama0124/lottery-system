"use client";

// ログイン方法の選択 (D-078)
// LINE と Apple のどちらでも登録・ログインできる。初めての人も同じボタンから進み、
// 未登録ならそれぞれの登録フォームが表示される。
// LINE アプリ内 (LIFF) では Endpoint URL の /line が直接開くため、この画面は通らない。
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Quasar } from "@/components/quasar";
import { useAuth } from "@/hooks/use-auth";

const ERRORS: Record<string, string> = {
  apple_unavailable: "現在 Apple でのサインインは利用できません。LINE でログインしてください",
  apple_cancelled: "Apple でのサインインを中止しました",
  apple_failed: "Apple でのサインインに失敗しました。もう一度お試しください",
  apple_expired: "時間が経ったため登録を続けられませんでした。もう一度 Apple でサインインしてください",
};

function AppleLogo() {
  return (
    <svg viewBox="0 0 17 20" aria-hidden="true" className="h-5 w-5 fill-current">
      <path d="M14.06 10.62c-.02-2.21 1.8-3.27 1.88-3.32-1.03-1.5-2.62-1.71-3.19-1.73-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76-1.48.02-2.85.86-3.61 2.19-1.54 2.67-.39 6.62 1.11 8.79.73 1.06 1.6 2.25 2.74 2.21 1.1-.04 1.52-.71 2.85-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.66-2.15.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.31-.89-2.33-3.53zM11.87 4.13c.61-.74 1.02-1.76.91-2.78-.88.04-1.94.59-2.57 1.32-.56.65-1.06 1.69-.93 2.69.98.08 1.98-.5 2.59-1.23z" />
    </svg>
  );
}

function LoginOptions() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, isLoading } = useAuth();
  const error = ERRORS[params.get("error") ?? ""];

  useEffect(() => {
    if (!isLoading && user) router.replace("/");
  }, [isLoading, user, router]);

  return (
    <div className="flex min-h-screen flex-col justify-center bg-brand-50 px-5 py-10">
      <div className="mb-8 text-center">
        <Quasar mood="happy" size={120} className="mx-auto" />
        <h1 className="mt-3 text-xl font-bold text-brand-700">練習抽選bot クエーさん</h1>
        <p className="mt-2 text-sm text-gray-500">ログイン方法を選んでください</p>
      </div>

      <div className="rounded-3xl bg-white p-6 shadow-sm">
        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
            <p className="text-sm text-red-600">{error}</p>
          </div>
        )}
        <div className="space-y-3">
          <Link
            href="/line"
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#06C755] py-4 text-base font-bold text-white active:scale-[0.98]"
          >
            LINEでログイン
          </Link>
          {/* Apple の画面へはページ遷移で移る（BFF が state と nonce を発行してからリダイレクトする）。
              API ルートなので Link のクライアント遷移は使わない */}
          <button
            type="button"
            onClick={() => window.location.assign("/api/auth/apple/start")}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-black py-4 text-base font-bold text-white active:scale-[0.98]"
          >
            <AppleLogo />
            Appleでサインイン
          </button>
        </div>
        <p className="mt-5 text-xs leading-relaxed text-gray-500">
          初めての方も、どちらかのボタンから登録できます。登録時に本名・学年・性別・マネージャー区分を入力します。
          LINE と Apple は別のアカウントとして扱われるため、毎回同じ方法でログインしてください。
        </p>
      </div>
      <p className="mt-6 text-center">
        <Link href="/privacy" className="text-xs text-gray-500 underline">
          プライバシーポリシー
        </Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginOptions />
    </Suspense>
  );
}
