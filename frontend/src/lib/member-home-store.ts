import type { Gender } from "@/types/api";
import { canVote, userScope, type MemberHome } from "./member-home";

// D-051 で使っていた端末保存の接頭辞。保存はやめたため、残っている分を消すためだけに使う (D-076)。
const LEGACY_PREFIX = "lottery:member:v1:";
const SIGNAL = "lottery:member:invalidate";
export type HomeState = {
  data?: MemberHome; refreshing: boolean; stale: boolean; error: string | null;
};
type FetchHome = (gender: Gender, month: string | null) => Promise<MemberHome>;

/**
 * メンバーホームの取得状態。毎回サーバーから取得し、端末にもページをまたいでも保存しない (D-076)。
 * 権限判定やJWTの保存には使用しない。
 */
export class MemberHomeStore {
  private state: HomeState = { refreshing: false, stale: true, error: null };
  private listeners = new Set<() => void>();
  private revision = 0;
  private request: Promise<void> | null = null;
  private disposed = false;
  constructor(
    readonly scope: string, readonly gender: Gender, readonly month: string | null,
    private fetchHome: FetchHome,
  ) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    active.add(this);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) active.delete(this);
    };
  };
  private set(patch: Partial<HomeState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private accepts(data: MemberHome): boolean {
    return userScope(data.user) === this.scope
      && data.months.every((m) => m.gender === this.gender)
      && (!data.detail || (data.detail.gender === this.gender && (!this.month || data.detail.id === this.month)))
      && (!data.voteStatus || (data.voteStatus.practice_month_id === data.detail?.id && data.user.gender === this.gender && canVote(data.user)))
      && (!data.participation || (data.detail?.status === "published" && data.participation.practice_month_id === data.detail.id))
      && (!data.myResults || (data.detail?.status === "published" && data.myResults.practice_month_id === data.detail.id && data.user.gender === this.gender && canVote(data.user)));
  }
  invalidate(clear = false) {
    this.revision++;
    this.set({ stale: true, ...(clear ? { data: undefined } : {}) });
    if (this.listeners.size) void this.refresh();
  }
  dispose() {
    this.disposed = true;
    this.revision++;
    this.set({ data: undefined, stale: true });
  }
  refresh = (): Promise<void> => {
    if (this.disposed) return Promise.resolve();
    if (this.request) return this.request;
    const revision = this.revision;
    this.set({ refreshing: true, error: null });
    this.request = (async () => {
      try {
        const data = await this.fetchHome(this.gender, this.month);
        if (revision !== this.revision) return;
        if (!this.accepts(data)) throw Object.assign(new Error("ユーザー情報が変わりました。ページを開き直してください"), { status: 403 });
        this.set({ data, stale: false });
      } catch (error) {
        if (revision !== this.revision) return;
        const status = (error as { status?: number })?.status;
        this.set({ error: error instanceof Error ? error.message : "取得に失敗しました", stale: true,
          ...([401, 403, 404].includes(status ?? 0) ? { data: undefined } : {}) });
      } finally {
        this.request = null;
        this.set({ refreshing: false });
        if (!this.disposed && revision !== this.revision && this.listeners.size) void this.refresh();
      }
    })();
    return this.request;
  };
}

/** 表示中の画面が購読しているものだけ。保存・投票などの成功時にまとめて再取得するために持つ。 */
const active = new Set<MemberHomeStore>();
function storage(): Storage | undefined {
  try { return typeof window === "undefined" ? undefined : window.localStorage; } catch { return undefined; }
}
function removeLegacyCache() {
  const local = storage();
  try { Object.keys(local ?? {}).filter((k) => k.startsWith(LEGACY_PREFIX)).forEach((k) => local?.removeItem(k)); } catch { /* optional */ }
}

/** 画面を開くたびに新しく作り、前回の取得結果を先に表示しない。 */
export function createMemberHomeStore(scope: string, gender: Gender, month: string | null) {
  removeLegacyCache();
  return new MemberHomeStore(scope, gender, month, async (g, m) => {
    const query = new URLSearchParams({ gender: g });
    if (m) query.set("month", m);
    const res = await fetch(`/api/member/home?${query}`, { credentials: "include", cache: "no-store" });
    if (!res.ok) {
      if (res.status === 401) window.dispatchEvent(new Event("lottery:session-expired"));
      throw Object.assign(new Error(res.status === 401 ? "再ログインしてください" : "練習情報の更新に失敗しました"), { status: res.status });
    }
    const data: MemberHome = await res.json();
    if (userScope(data.user) !== scope) window.dispatchEvent(new Event("lottery:session-expired"));
    return data;
  });
}

/** 日程・投票・公開などの保存成功後だけ呼ぶ。表示中の画面を再取得し、別タブにも通知する。 */
export function invalidateMemberHomes(clear = false, broadcast = true) {
  if (broadcast) {
    try { storage()?.setItem(SIGNAL, JSON.stringify({ at: Date.now(), clear, nonce: Math.random() })); } catch { /* 同じタブは下で再取得する。 */ }
  }
  active.forEach((store) => store.invalidate(clear));
}

export function clearMemberHomes() {
  // ログアウト後に保留中の取得結果が表示されないよう破棄する。
  active.forEach((store) => store.dispose());
  active.clear();
  removeLegacyCache();
}

export function listenForMemberInvalidation(callback: () => void) {
  const listener = (event: StorageEvent) => {
    if (event.key === SIGNAL) {
      invalidateMemberHomes(true, false);
      callback();
    }
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
