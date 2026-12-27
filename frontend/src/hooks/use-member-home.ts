"use client";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createMemberHomeStore, type HomeState } from "@/lib/member-home-store";
import { userScope } from "@/lib/member-home";
import type { Gender, UserProfile } from "@/types/api";

const EMPTY: HomeState = { refreshing: false, stale: true, error: null };
const emptySnapshot = () => EMPTY;
const emptySubscribe = () => () => {};

export function useMemberHome(user: UserProfile | null, gender: Gender | null, month: string | null) {
  // 画面を開くたび・月や性別を切り替えるたびにサーバーから取得する。前回の結果は先に出さない (D-076)。
  const scope = user ? userScope(user) : null;
  const store = useMemo(() => scope && gender ? createMemberHomeStore(scope, gender, month) : null, [scope, gender, month]);
  const state = useSyncExternalStore(store?.subscribe ?? emptySubscribe, store?.getSnapshot ?? emptySnapshot, emptySnapshot);
  useEffect(() => {
    if (!store) return;
    void store.refresh();
    const refresh = () => { if (document.visibilityState === "visible") void store.refresh(); };
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [store]);
  return { ...state, refresh: store?.refresh ?? (async () => {}) };
}
