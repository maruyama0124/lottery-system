"use client";

// 利用状況の画面の「誰が・どの学年が」。学年ごとの表、メンバーごとの表、抽選の記録
import { useMemo, useState } from "react";
import type { PersonUsage, UsagePeople } from "@/types/api";
import { NO_FILTER, isInactive, isVoter, matchesFilter, openedWithin, type MemberFilter } from "@/lib/member-filter";

const GENDER = { male: "男子", female: "女子" } as const;
const OPEN_MODE: Record<string, string> = {
  ios_app: "iOS アプリ", standalone: "ホーム画面", browser: "ブラウザ", line: "LINE 内",
};
const DAY = 24 * 60 * 60 * 1000;

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("ja-JP", { year: "numeric", month: "numeric", day: "numeric" });
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

function relative(iso: string | null, now: number) {
  if (!iso) return "記録なし";
  const d = Math.floor((now - Date.parse(iso)) / DAY);
  if (d <= 0) return "今日";
  if (d < 30) return `${d}日前`;
  return fmtDate(iso);
}

/** 改善のヒントに添える名前の一覧 */
export function SignalNames({ id, people, now }: { id?: string; people: UsagePeople; now: number }) {
  let names: string[] = [];
  if (id === "pending") names = people.members.filter((p) => !p.is_approved).map((p) => `${p.name}（${GENDER[p.gender]}${p.grade}年）`);
  if (id === "inactive") names = people.members.filter((p) => isInactive(p, now)).map((p) => `${p.name}（${GENDER[p.gender]}${p.grade}年）`);
  if (id === "zero_wins") {
    names = people.zero_wins.map((z) => `${z.year_month} ${GENDER[z.gender]}: ${z.name}（${z.grade}年・投票${z.votes_count}日）`);
  }
  if (id === "reruns") {
    const count = (x: UsagePeople["executions"][number]) =>
      people.executions.filter((y) => y.year_month === x.year_month && y.gender === x.gender).length;
    names = people.executions.filter((x) => count(x) > 1).map((x) => `${fmtDateTime(x.executed_at)} ${x.year_month} ${GENDER[x.gender]} ${x.executed_by}`);
  }
  if (!names.length) return null;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs font-bold text-brand-700">{names.length}件を見る</summary>
      <ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto text-xs text-gray-600">
        {names.map((n, i) => <li key={i}>{n}</li>)}
      </ul>
    </details>
  );
}

export function GradeTable({ people, now }: { people: UsagePeople; now: number }) {
  const voters = people.members.filter(isVoter);
  const groups = (["male", "female"] as const).flatMap((g) => [
    ...[1, 2, 3].map((grade) => ({ label: `${GENDER[g]} ${grade}年`, rows: voters.filter((p) => p.gender === g && p.grade === grade && !p.is_manager) })),
    { label: `${GENDER[g]} マネージャー`, rows: voters.filter((p) => p.gender === g && p.is_manager) },
  ]).filter((x) => x.rows.length);
  const cells = (rows: PersonUsage[]) => {
    const latest = rows.filter((p) => p.latest_month);
    const voted = latest.filter((p) => p.latest_votes > 0);
    return [
      rows.length,
      `${rows.filter((p) => openedWithin(p, 7, now)).length}人（${pct(rows.filter((p) => openedWithin(p, 7, now)).length, rows.length)}）`,
      `${rows.filter((p) => p.has_push).length}人（${pct(rows.filter((p) => p.has_push).length, rows.length)}）`,
      `${voted.length}人（${pct(voted.length, latest.length)}）`,
      voted.length ? `${(voted.reduce((a, p) => a + p.latest_votes, 0) / voted.length).toFixed(1)}日` : "—",
      voted.length ? `${(voted.reduce((a, p) => a + p.latest_assigned, 0) / voted.length).toFixed(1)}日` : "—",
      rows.filter((p) => isInactive(p, now)).length,
    ];
  };
  return (
    <Table
      head={["学年", "人数", "7日以内に開いた", "通知を受け取る", "直近の月に投票", "投票した日数", "決まった参加日", "3か月投票なし"]}
      rows={[...groups.map((g) => [g.label, ...cells(g.rows)]), ["合計", ...cells(voters)]]}
      boldLast
    />
  );
}

type SortKey = "grade" | "opened" | "votes" | "assigned" | "recent";

export function MemberTable({ people, now }: { people: UsagePeople; now: number }) {
  const [f, setF] = useState<MemberFilter>(NO_FILTER);
  const set = <K extends keyof MemberFilter>(k: K) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const [sort, setSort] = useState<SortKey>("grade");
  const filtered = JSON.stringify(f) !== JSON.stringify(NO_FILTER);
  const rows = useMemo(() => {
    const list = people.members.filter((p) => matchesFilter(p, f, now));
    const opened = (p: PersonUsage) => (p.last_opened_at ? Date.parse(p.last_opened_at) : 0);
    const by: Record<SortKey, (a: PersonUsage, b: PersonUsage) => number> = {
      grade: (a, b) => a.gender.localeCompare(b.gender) || a.grade - b.grade || a.name.localeCompare(b.name, "ja"),
      opened: (a, b) => opened(b) - opened(a),
      votes: (a, b) => b.latest_votes - a.latest_votes,
      assigned: (a, b) => b.latest_assigned - a.latest_assigned,
      recent: (a, b) => a.recent_months_voted - b.recent_months_voted,
    };
    return [...list].sort(by[sort]);
  }, [people, f, sort, now]);

  const kind = (p: PersonUsage) => [
    !p.is_approved && "承認待ち", p.role === "representative" && "代表", p.is_manager && "マネージャー", p.is_observer && "閲覧専用",
  ].filter(Boolean).join("・");

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <Select value={f.gender} onChange={set("gender")} options={[["all", "男女"], ["male", "男子"], ["female", "女子"]]} />
        <Select value={f.grade} onChange={set("grade")} options={[["all", "全学年"], ["1", "1年"], ["2", "2年"], ["3", "3年"]]} />
        <Select value={f.kind} onChange={set("kind")} options={[
          ["all", "全区分"], ["member", "一般の選手"], ["pending", "承認待ち"], ["representative", "代表"],
          ["manager", "マネージャー"], ["observer", "閲覧専用"],
        ]} />
        <Select value={f.openMode} onChange={set("openMode")} options={[
          ["all", "開き方すべて"], ["ios_app", "iOS アプリ"], ["standalone", "ホーム画面"], ["browser", "ブラウザ"],
          ["line", "LINE 内"], ["none", "開き方の記録なし"],
        ]} />
        <Select value={f.opened} onChange={set("opened")} options={[
          ["all", "最後に開いた: すべて"], ["d7", "7日以内に開いた"], ["d30", "30日以内に開いた"],
          ["older", "30日より前"], ["never", "開いた記録なし"],
        ]} />
        <Select value={f.push} onChange={set("push")} options={[["all", "通知: すべて"], ["yes", "通知あり"], ["no", "通知なし"]]} />
        <Select value={f.latest} onChange={set("latest")} options={[
          ["all", "直近の月: すべて"], ["voted", "直近の月に投票した"], ["not_voted", "直近の月に投票していない"],
          ["zero", "投票したのに参加日0回"],
        ]} />
        <label className="inline-flex items-center gap-1.5 text-gray-700">
          <input type="checkbox" checked={f.inactive} onChange={(e) => set("inactive")(e.target.checked)} />3か月投票なし
        </label>
        <input value={f.q} onChange={(e) => set("q")(e.target.value)} placeholder="名前で絞り込み"
          className="rounded-lg border border-gray-300 px-3 py-1.5" />
        {filtered && (
          <button type="button" onClick={() => setF(NO_FILTER)} className="text-sm font-bold text-brand-700 hover:underline">条件をクリア</button>
        )}
      </div>
      <div className="mb-3 flex items-center gap-2 text-sm">
        <Select value={sort} onChange={(v) => setSort(v as SortKey)} options={[
          ["grade", "学年順"], ["opened", "最近開いた順"], ["votes", "投票した日数の多い順"],
          ["assigned", "参加日の多い順"], ["recent", "3か月の投票が少ない順"],
        ]} />
        <span className="ml-auto text-gray-500">{rows.length}人{filtered && ` / ${people.members.length}人`}</span>
      </div>
      <div className="max-h-[560px] overflow-y-auto">
        <Table
          head={["名前", "学年", "区分", "最後に開いた", "開き方", "通知", "直近の月", "投票した日数", "参加日", "3か月の投票", "登録日"]}
          rows={rows.map((p) => [
            p.name, `${GENDER[p.gender]} ${p.grade}年`, kind(p) || "—", relative(p.last_opened_at, now),
            p.last_open_mode ? OPEN_MODE[p.last_open_mode] ?? p.last_open_mode : "—", p.has_push ? "あり" : "—",
            p.latest_month ?? "—", p.latest_votes ? `${p.latest_votes}日` : "—", p.latest_assigned ? `${p.latest_assigned}日` : "—",
            p.recent_months ? `${p.recent_months_voted} / ${p.recent_months}` : "—", fmtDate(p.created_at),
          ])}
          highlight={rows.map((p) => isVoter(p) && p.latest_votes > 0 && p.latest_assigned === 0)}
          stickyHead
        />
      </div>
    </div>
  );
}

export function LotteryLog({ people }: { people: UsagePeople }) {
  const months = Array.from(new Set(people.zero_wins.map((z) => `${z.year_month}|${z.gender}`)));
  return (
    <div className="grid grid-cols-2 gap-5">
      <div>
        <h4 className="mb-2 text-xs font-bold text-gray-500">抽選を実行した記録</h4>
        <div className="max-h-[360px] overflow-y-auto">
          <Table head={["日時", "月", "性別", "実行した人", "状態", "決まった参加日"]}
            rows={people.executions.map((x) => [fmtDateTime(x.executed_at), x.year_month, GENDER[x.gender], x.executed_by,
              x.is_active ? "今の結果" : "やり直し前", x.is_active ? x.assigned : "—"])}
            stickyHead />
        </div>
      </div>
      <div>
        <h4 className="mb-2 text-xs font-bold text-gray-500">投票したのに参加日が0回だった人</h4>
        {months.length ? (
          <div className="space-y-3">
            {months.map((key) => {
              const [ym, g] = key.split("|") as [string, "male" | "female"];
              const list = people.zero_wins.filter((z) => z.year_month === ym && z.gender === g);
              return (
                <div key={key}>
                  <p className="text-sm font-bold text-gray-900">{ym} {GENDER[g]}（{list.length}人）</p>
                  <p className="text-sm text-gray-700">{list.map((z) => `${z.name}（${z.grade}年・投票${z.votes_count}日）`).join("、")}</p>
                </div>
              );
            })}
          </div>
        ) : <p className="text-sm text-gray-500">いません</p>}
      </div>
    </div>
  );
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded-lg border border-gray-300 bg-white px-2 py-1.5">
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

function Table({ head, rows, boldLast, highlight, stickyHead }: {
  head: string[]; rows: (string | number)[][]; boldLast?: boolean; highlight?: boolean[]; stickyHead?: boolean;
}) {
  if (!rows.length) return <p className="py-2 text-sm text-gray-500">データがありません</p>;
  return (
    <table className="w-full text-sm tabular-nums">
      <thead className={stickyHead ? "sticky top-0 bg-white" : ""}>
        <tr className="border-b border-gray-200 text-xs text-gray-500">
          {head.map((h, i) => <th key={h} className={`whitespace-nowrap px-3 py-2 font-semibold ${i === 0 ? "text-left" : "text-right"}`}>{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className={`border-b border-gray-100 last:border-0 hover:bg-gray-50 ${boldLast && i === rows.length - 1 ? "font-bold" : ""} ${highlight?.[i] ? "bg-red-50" : ""}`}>
            {r.map((v, j) => <td key={j} className={`whitespace-nowrap px-3 py-2 ${j === 0 ? "text-left text-gray-900" : "text-right text-gray-700"}`}>{v}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
