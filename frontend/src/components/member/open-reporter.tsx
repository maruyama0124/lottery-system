"use client";

// アプリを開いたことを記録する (D-086)。1回の起動につき1回だけ送る。
// 記録するのは開いた方法（iOS アプリ / ホーム画面 / ブラウザ / LINE）だけで、利用状況の集計に使う。
import { useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { reportOpen } from "@/lib/push";

const KEY = "lottery:open-reported";

export function OpenReporter() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    try {
      if (sessionStorage.getItem(KEY) === user.id) return;
      sessionStorage.setItem(KEY, user.id);
    } catch { /* 保存できない環境では毎回送ってもよい */ }
    // 記録できなくても画面の利用には影響させない
    reportOpen().catch(() => {});
  }, [user]);
  return null;
}
