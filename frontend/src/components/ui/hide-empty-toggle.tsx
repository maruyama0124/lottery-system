"use client";

// 行を隠すトグル (D-081)
// メンバーの練習参加表では「参加日がない人」、代表の結果画面（一覧表・メンバー別）では「投票がない人」を隠す。
// 選んだ状態は画面ごとにこのブラウザへ保存し、次に開いたときも引き継ぐ。
import { useCallback, useSyncExternalStore } from "react";

export type HideEmptyScope = "member" | "admin";

const KEY = (scope: HideEmptyScope) => `lottery:hide-empty-rows:v1:${scope}`;
const EVENT = "lottery:hide-empty-rows";

function read(scope: HideEmptyScope): boolean {
  try { return localStorage.getItem(KEY(scope)) === "1"; } catch { return false; }
}

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(EVENT, callback);
  };
}

export function useHideEmptyRows(scope: HideEmptyScope): [boolean, (next: boolean) => void] {
  const hide = useSyncExternalStore(subscribe, () => read(scope), () => false);
  const setHide = useCallback((next: boolean) => {
    try { localStorage.setItem(KEY(scope), next ? "1" : "0"); } catch { /* 保存できなくても表示は切り替えない */ }
    window.dispatchEvent(new Event(EVENT));
  }, [scope]);
  return [hide, setHide];
}

/** 参加日（割当）が1日もない行を除く */
export function withoutEmptyRows<T extends { practice_ids: readonly string[] }>(rows: T[], hide: boolean): T[] {
  return hide ? rows.filter((r) => r.practice_ids.length > 0) : rows;
}

export function HideEmptyToggle({
  checked, onChange, hiddenCount, className = "", label = "参加日がない人を隠す",
}: {
  /** トグルの文言。代表画面は「投票がない人を隠す」 */
  label?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  /** 隠している人数。0 のときは表示しない */
  hiddenCount?: number;
  className?: string;
}) {
  return (
    <label className={`inline-flex cursor-pointer select-none items-center gap-2 text-xs font-bold text-gray-600 ${className}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-brand-600" : "bg-gray-300"}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`}
        />
      </button>
      {label}
      {checked && !!hiddenCount && <span className="font-medium text-gray-400">（{hiddenCount}人を非表示）</span>}
    </label>
  );
}
