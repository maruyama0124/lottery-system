"use client";

// ホームの通知の案内 (D-087)。通知に対応した画面（iOS アプリ・Android の Chrome など）で、
// まだ通知を受け取っていない人にだけ表示する。許可を求めるのは「通知を受け取る」を押したときだけ。
// 「閉じる」を押すと、この端末では以後表示しない。止めるのはアカウント画面から行う。
import { useEffect, useState } from "react";
import { enablePush, getPushState } from "@/lib/push";

export const NOTIFICATION_PROMPT_HIDDEN_KEY = "lottery:notification-prompt:hidden:v1";

type View = "hidden" | "offer" | "enabled" | "denied";

function dismissed(): boolean {
  try { return localStorage.getItem(NOTIFICATION_PROMPT_HIDDEN_KEY) === "1"; } catch { return false; }
}

function remember() {
  try { localStorage.setItem(NOTIFICATION_PROMPT_HIDDEN_KEY, "1"); } catch { /* この表示中だけ閉じる */ }
}

export function NotificationPrompt() {
  const [view, setView] = useState<View>("hidden");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dismissed()) return;
    let active = true;
    // 端末とブラウザの状態が分かるまで出さない（対応しない画面・設定済みの人にはちらつかせない）
    getPushState().then((state) => { if (active && state === "off") setView("offer"); }).catch(() => {});
    return () => { active = false; };
  }, []);

  function close() {
    remember();
    setView("hidden");
  }

  async function enable() {
    setBusy(true);
    setError(null);
    try {
      const state = await enablePush();
      if (state === "on") { remember(); setView("enabled"); }
      else if (state === "denied") { remember(); setView("denied"); }
    } catch {
      setError("通知の設定を変更できませんでした。時間をおいてもう一度お試しください。");
    } finally {
      setBusy(false);
    }
  }

  if (view === "hidden") return null;
  return (
    <section aria-label="通知の案内" className="rounded-2xl border border-brand-200 bg-white px-4 py-3 shadow-sm">
      {view === "offer" && (
        <>
          <p className="text-sm font-bold text-brand-800">通知を受け取る</p>
          <p className="mt-1 text-sm text-gray-600">投票受付の開始、締切当日、抽選結果の公開をお知らせします。</p>
          {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={close} disabled={busy}
              className="flex-1 rounded-full border-2 border-gray-200 bg-white py-2.5 text-sm font-bold text-gray-600 disabled:opacity-60">
              閉じる
            </button>
            <button type="button" onClick={() => void enable()} disabled={busy}
              className="flex-1 rounded-full bg-brand-600 py-2.5 text-sm font-bold text-white disabled:opacity-60">
              {busy ? "設定中..." : "通知を受け取る"}
            </button>
          </div>
        </>
      )}
      {view !== "offer" && (
        <div className="flex items-start gap-3">
          <p role="status" className="flex-1 text-sm text-gray-700">
            {view === "enabled"
              ? "通知を受け取る設定にしました。止める場合はアカウント画面から変更できます。"
              : "端末の設定で通知が許可されていません。受け取る場合は設定から通知を許可してください。"}
          </p>
          <button type="button" onClick={() => setView("hidden")} className="text-sm font-bold text-gray-500">
            閉じる
          </button>
        </div>
      )}
    </section>
  );
}
