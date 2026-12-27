"use client";

// アカウント — 本人による退会 (REQ-007.4 / D-076)
// 退会は論理削除で、参加の履歴は残る。登録したときと同じ方法（LINE または Apple）でもう一度登録すると同じアカウントに戻る。再登録後は管理者の承認が必要 (D-077)。
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorMessage } from "@/components/ui/error-message";
import { Loading } from "@/components/ui/loading";
import { apiClient, ApiClientError } from "@/lib/api-client";
import { useAuth } from "@/hooks/use-auth";

const GENDER_LABEL = { male: "男子", female: "女子" } as const;

export default function AccountPage() {
  const { user, isLoading, logout } = useAuth();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false);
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
            これまでの参加の記録は残ります。再度利用する場合は、登録したときと同じ方法（LINE または Apple）でもう一度登録してください。再登録後は、管理者の承認が済むまで投票できません。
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
        </dl>
        <p className="mt-3 text-xs text-gray-500">登録内容の変更は代表に連絡してください。</p>
      </section>

      <section className="rounded-3xl bg-white p-5 shadow-sm">
        <h2 className="font-bold text-gray-900">退会</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-600">
          <li>退会すると、投票と抽選の対象から外れ、このアプリを利用できなくなります。</li>
          <li>これまでの参加の記録は削除されず、代表の画面に残ります。</li>
          <li>再度利用する場合は、登録したときと同じ方法（LINE または Apple）でもう一度登録すると同じアカウントに戻ります。再登録後は、管理者の承認が済むまで投票できません。</li>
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
    </main>
  );
}
