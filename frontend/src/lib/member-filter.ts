// 利用状況の画面の「メンバーごと」の表の絞り込み。画面から切り離してテストする
import type { PersonUsage } from "@/types/api";

const DAY = 24 * 60 * 60 * 1000;

/** 投票できる人 (承認済み・閲覧専用でない) */
export const isVoter = (p: PersonUsage) => p.is_approved && !p.is_observer;
export const openedWithin = (p: PersonUsage, days: number, now: number) =>
  !!p.last_opened_at && now - Date.parse(p.last_opened_at) <= days * DAY;
/** 登録から30日以上たち、直近3か月に一度も投票していない人 (改善のヒントと同じ条件) */
export const isInactive = (p: PersonUsage, now: number) =>
  isVoter(p) && now - Date.parse(p.created_at) >= 30 * DAY && p.recent_months > 0 && p.recent_months_voted === 0;

/** 絞り込みの条件。all は絞らない */
export interface MemberFilter {
  gender: "all" | "male" | "female";
  grade: "all" | "1" | "2" | "3";
  kind: "all" | "member" | "pending" | "representative" | "manager" | "observer";
  openMode: "all" | "ios_app" | "standalone" | "browser" | "line" | "none";
  opened: "all" | "d7" | "d30" | "older" | "never";
  push: "all" | "yes" | "no";
  latest: "all" | "voted" | "not_voted" | "zero";
  inactive: boolean;
  q: string;
}

export const NO_FILTER: MemberFilter = {
  gender: "all", grade: "all", kind: "all", openMode: "all", opened: "all", push: "all", latest: "all", inactive: false, q: "",
};

export function matchesFilter(p: PersonUsage, f: MemberFilter, now: number): boolean {
  const kindOk = {
    all: true,
    member: isVoter(p) && p.role !== "representative" && !p.is_manager,
    pending: !p.is_approved,
    representative: p.role === "representative",
    manager: p.is_manager,
    observer: p.is_observer,
  }[f.kind];
  const openedOk = {
    all: true,
    d7: openedWithin(p, 7, now),
    d30: openedWithin(p, 30, now),
    older: !!p.last_opened_at && !openedWithin(p, 30, now),
    never: !p.last_opened_at,
  }[f.opened];
  const latestOk = {
    all: true,
    voted: p.latest_votes > 0,
    not_voted: !!p.latest_month && p.latest_votes === 0,
    zero: p.latest_votes > 0 && p.latest_assigned === 0,
  }[f.latest];
  return (f.gender === "all" || p.gender === f.gender)
    && (f.grade === "all" || String(p.grade) === f.grade)
    && kindOk
    && (f.openMode === "all" || (f.openMode === "none" ? !p.last_open_mode : p.last_open_mode === f.openMode))
    && openedOk
    && (f.push === "all" || p.has_push === (f.push === "yes"))
    && latestOk
    && (!f.inactive || isInactive(p, now))
    && (!f.q || p.name.includes(f.q));
}
