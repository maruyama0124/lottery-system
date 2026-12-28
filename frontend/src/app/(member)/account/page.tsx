"use client";

// アカウント — 本人による退会 (REQ-007.4 / D-076)
// 退会は論理削除で、参加の履歴は残る。登録したときと同じ方法（LINE または Apple）でもう一度登録すると同じアカウントに戻る。再登録後は管理者の承認が必要 (D-077)。
// 登録に使ったログイン方法を表示し、案内もその方法で書く (D-082)。
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { NotificationSettings } from "@/components/member/notification-settings";
import { ErrorMessage } from "@/components/ui/error-message";
import { Loading } from "@/components/ui/loading";
import { apiClient, ApiClientError } from "@/lib/api-client";
import { useAuth } from "@/hooks/use-auth";

const GENDER_LABEL = { male: "男子", female: "女子" } as const;
const LOGIN_LABEL = { line: "LINE", apple: "Apple" } as const;

/** 再登録の案内。登録した方法が分かれば、その方法を名指しする (D-082) */
function reRegisterText(method: "line" | "apple" | null | undefined): string {
  const how = method ? LOGIN_LABEL[method] : "登録したときと同じ方法（LINE または Apple）";
  return `再度利用する場合は、${how}でもう一度登録すると同じアカウントに戻ります。再登録後は、管理者の承認が済むまで投票できません。`;
}

export default function AccountPage() {
  const { user, isLoading, logout } = useAuth();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false);
  // 退会後はログアウトしてユーザー情報が消えるため、案内に使うログイン方法を先に控えておく
  const [withdrawnMethod, setWithdrawnMethod] = useState<"line" | "apple" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 退会の完了後はログアウト状態になるが、そのまま完了表示を続ける（ログイン画面へは送らない）。
  useEffect(() => {
    if (!isLoading && !user && !withdrawn) router.push("/login");
  }, [isLoading, user, withdrawn, router]);

  const withdraw = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await apiClient.delete<void>("/v1/users/me");
      setWithdrawnMethod(user?.login_method ?? null);
      setWithdrawn(true);
      // 退会済みのトークンは使えないため、Cookie も消しておく。失敗しても退会自体は完了している。
      await logout().catch(() => {});
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "退会の手続きに失敗しました");
    } finally {
      setSubmitting(false);
    }
  };

  if (withdrawn) {
    return (
      <main className="space-y-4 px-4 pt-10">
        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <h1 className="text-lg font-bold text-gray-900">退会しました</h1>
          <p className="mt-2 text-sm text-gray-600">
            参加した月の参加表と結果には名前が残ります。{reRegisterText(withdrawnMethod)}
          </p>
        </section>
      </main>
    );
  }

  if (isLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loading />
      </div>
    );
  }

  return (
    <main className="space-y-4 px-4 pb-10 pt-6">
      <Link href="/" className="inline-block text-sm font-bold text-brand-600">
        ← ホームに戻る
      </Link>
      <h1 className="text-xl font-bold text-gray-900">アカウント</h1>

      <section className="rounded-3xl bg-white p-5 shadow-sm">
        <dl className="space-y-2 text-sm">
          <div className="flex gap-3"><dt className="w-16 shrink-0 text-gray-500">名前</dt><dd className="font-bold text-gray-900">{user.name}</dd></div>
          <div className="flex gap-3"><dt className="w-16 shrink-0 text-gray-500">学年</dt><dd className="text-gray-900">{user.grade}年</dd></div>
          <div className="flex gap-3"><dt className="w-16 shrink-0 text-gray-500">性別</dt><dd className="text-gray-900">{GENDER_LABEL[user.gender as keyof typeof GENDER_LABEL] ?? user.gender}</dd></div>
          <div className="flex gap-3"><dt className="w-16 shrink-0 text-gray-500">区分</dt><dd className="text-gray-900">{user.is_manager ? "マネージャー" : "プレイヤー"}{user.role === "representative" ? "・代表" : ""}</dd></div>
          {user.login_method && (
            <div className="flex gap-3"><dt className="w-16 shrink-0 text-gray-500">ログイン</dt><dd className="text-gray-900">{LOGIN_LABEL[user.login_method]}</dd></div>
          )}
        </dl>
        <p className="mt-3 text-xs text-gray-500">
          登録内容の変更は代表に連絡してください。
          {user.login_method && ` LINE と Apple は別のアカウントになるため、次回も${LOGIN_LABEL[user.login_method]}でログインしてください。`}
        </p>
      </section>

      <NotificationSettings />

      <section className="rounded-3xl bg-white p-5 shadow-sm">
        <h2 className="font-bold text-gray-900">退会</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-600">
          <li>退会すると、投票と抽選の対象から外れ、このアプリを利用できなくなります。</li>
          <li>参加した月の参加表と結果には、名前と参加日がそのまま残ります。</li>
          <li>{reRegisterText(user.login_method)}</li>
          {user.role === "representative" && (
            <li>代表の権限は引き継がれません。代表が他にいない場合は退会できません。</li>
          )}
        </ul>

        {error && <div className="mt-4"><ErrorMessage message={error} /></div>}

        {!confirming ? (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="mt-4 w-full rounded-full border-2 border-red-200 bg-white py-3 text-sm font-bold text-red-600"
          >
            退会する
          </button>
        ) : (
          <div className="mt-4 rounded-2xl bg-red-50 p-4">
            <p className="text-sm font-bold text-red-800">本当に退会しますか？</p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-full bg-white py-3 text-sm font-bold text-gray-700 disabled:opacity-60"
              >
                やめる
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void withdraw()}
                className="flex-1 rounded-full bg-red-600 py-3 text-sm font-bold text-white disabled:opacity-60"
              >
                {submitting ? "手続き中..." : "退会する"}
              </button>
            </div>
          </div>
        )}
      </section>

      <p className="text-center">
        <Link href="/privacy" className="text-xs text-gray-500 underline">
          プライバシーポリシー
        </Link>
      </p>
    </main>
  );
}
