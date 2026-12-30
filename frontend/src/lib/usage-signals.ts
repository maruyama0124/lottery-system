// 利用状況から「改善のヒント」を判定する。画面から切り離してテストする
import type { UsageMetrics, UsageMonth } from "@/types/api";

export type SignalLevel = "critical" | "serious" | "warning" | "info" | "good";

export interface Signal {
  /** 画面で名前の一覧を添えるための目印 */
  id?: "pending" | "zero_wins" | "inactive" | "reruns";
  level: SignalLevel;
  text: string;
  detail?: string;
}

export const GENDER_LABEL = { male: "男子", female: "女子" } as const;

export function pct(a: number, b: number): number | null {
  return b > 0 ? Math.round((a / b) * 1000) / 10 : null;
}

/** 投票できる人（今の人数）のうち、1日でも投票した人の割合 */
export function voteRate(m: UsageMonth): number | null {
  return pct(m.voters, m.eligible_now);
}

/** 受付が始まっている月のうち、いちばん新しいもの */
export function latestStartedMonth(d: UsageMetrics, now = Date.now()): UsageMonth | undefined {
  return d.months
    .filter((m) => Date.parse(m.vote_starts_at) <= now)
    .sort((a, b) => a.year_month.localeCompare(b.year_month) || a.gender.localeCompare(b.gender))
    .at(-1);
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function usageSignals(d: UsageMetrics, now = Date.now()): Signal[] {
  const out: Signal[] = [];
  const m = d.members;

  if (m.pending > 0) {
    const days = Math.floor(m.pending_oldest_days ?? 0);
    out.push({ id: "pending", level: days >= 2 ? "serious" : "warning", text: `承認待ちが ${m.pending}人（最長 ${days}日）` });
  }

  const misses = sum(d.months.map((r) => r.zero_wins));
  if (misses > 0) {
    out.push({
      id: "zero_wins",
      level: "critical",
      text: `投票したのに参加日が0回の人が延べ ${misses}人`,
      detail: d.months.filter((r) => r.zero_wins > 0)
        .map((r) => `${r.year_month} ${GENDER_LABEL[r.gender]} ${r.zero_wins}人`).join("、"),
    });
  }

  const sent = sum(d.deliveries.map((r) => r.n));
  const bad = sum(d.deliveries.filter((r) => r.status === "failed" || r.status === "expired").map((r) => r.n));
  const badRate = pct(bad, sent);
  if (badRate != null && badRate > 5) out.push({ level: "serious", text: `通知の ${badRate}% が届いていない` });

  const pushRate = pct(d.push.members_with_push, d.push.members);
  if (pushRate != null && pushRate < 60) out.push({ level: "warning", text: `通知を受け取っている人が ${pushRate}%` });

  const latest = latestStartedMonth(d, now);
  const rate = latest ? voteRate(latest) : null;
  if (latest && rate != null && rate < 70) {
    out.push({ level: "warning", text: `${latest.year_month} ${GENDER_LABEL[latest.gender]}の投票率が ${rate}%` });
  }

  if (d.inactive_voters > 0) out.push({ id: "inactive", level: "info", text: `直近3か月に投票していない人が ${d.inactive_voters}人` });

  const timing = Object.fromEntries(d.vote_timing.map((r) => [r.bucket, r.n]));
  const lastDay = (timing.last_day_before_reminder ?? 0) + (timing.last_day_after_reminder ?? 0);
  const lastDayRate = pct(lastDay, sum(d.vote_timing.map((r) => r.n)));
  if (lastDayRate != null && lastDayRate >= 40) out.push({ level: "info", text: `初めての投票の ${lastDayRate}% が締切当日` });

  const reruns = d.months.filter((r) => r.executions > 1);
  if (reruns.length) {
    out.push({
      id: "reruns",
      level: "info",
      text: `抽選をやり直した月が ${reruns.length}件`,
      detail: reruns.map((r) => `${r.year_month} ${GENDER_LABEL[r.gender]} ${r.executions}回`).join("、"),
    });
  }

  const manualRate = pct(sum(d.months.map((r) => r.manual)), sum(d.months.map((r) => r.assigned)));
  if (manualRate != null && manualRate > 10) out.push({ level: "info", text: `参加日の ${manualRate}% が手作業での追加` });

  if (!out.length) out.push({ level: "good", text: "目立った問題はありません" });
  return out;
}
