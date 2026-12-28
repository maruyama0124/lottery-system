"use client";

// 通知の設定 (D-086)。この端末で通知を受け取るかを切り替える。
import { useEffect, useState } from "react";
import { disablePush, enablePush, getPushState, type PushState } from "@/lib/push";

const NOTICE: Partial<Record<PushState, string>> = {
  on: "この端末で通知を受け取っています。",
  off: "この端末では通知を受け取っていません。",
  denied: "端末の設定で通知が許可されていません。設定から通知を許可してください。",
  line: "LINE アプリ内では通知を受け取れません。iPhone はクエーさんのアプリ、Android は Chrome で開いてください。",
  unsupported: "この画面では通知を受け取れません。iPhone はクエーさんのアプリ、Android は Chrome で開いてください。",
};

export function NotificationSettings() {
  const [state, setState] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getPushState().then((s) => active && setState(s)).catch(() => active && setState("unsupported"));
    return () => { active = false; };
  }, []);

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      if (state === "on") {
        await disablePush();
        setState("off");
      } else {
        setState(await enablePush());
      }
    } catch {
      setError("通知の設定を変更できませんでした。時間をおいてもう一度お試しください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-3xl bg-white p-5 shadow-sm">
      <h2 className="font-bold text-gray-900">通知</h2>
      <p className="mt-2 text-sm text-gray-600">
        投票受付の開始、締切当日、抽選結果の公開と参加日の変更をお知らせします。
      </p>
      {state === "loading" ? (
        <p className="mt-3 text-sm text-gray-500">確認中...</p>
      ) : (
        <p className="mt-3 text-sm text-gray-700">{NOTICE[state]}</p>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
      {(state === "on" || state === "off") && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggle()}
          className={
            state === "on"
              ? "mt-4 w-full rounded-full border-2 border-gray-200 bg-white py-3 text-sm font-bold text-gray-700 disabled:opacity-60"
              : "mt-4 w-full rounded-full bg-brand-600 py-3 text-sm font-bold text-white disabled:opacity-60"
          }
        >
          {busy ? "設定中..." : state === "on" ? "通知を止める" : "通知を受け取る"}
        </button>
      )}
    </section>
  );
}
