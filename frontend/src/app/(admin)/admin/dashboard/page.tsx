"use client";

// 利用状況 — 使われ方と改善点を数で確かめる。人数・件数だけを表示する
import { AdminHeader } from "@/components/admin/header";
import { ErrorMessage } from "@/components/ui/error-message";
import { Loading } from "@/components/ui/loading";
import { useApi } from "@/hooks/use-api";
import { useRequireRepresentative } from "@/hooks/use-auth";
import {
  GENDER_LABEL, latestStartedMonth, pct, usageSignals, voteRate, type SignalLevel,
} from "@/lib/usage-signals";
import type { UsageMetrics } from "@/types/api";

// 男女の2系列は検証済みの分類色の1・2番目 (青・橙)
const SERIES = { male: "#257de0", female: "#f47230" } as const;
const BAR = "#257de0";

const LABELS: Record<string, Record<string, string>> = {
  open_mode: { ios_app: "iOS アプリ", standalone: "ホーム画面", browser: "ブラウザ", line: "LINE 内", unknown: "記録なし" },
  recency: { d1: "24時間以内", d7: "7日以内", d30: "30日以内", older: "30日より前", never: "記録なし" },
  timing: {
    first_day: "受付開始から1日以内", middle: "受付期間の途中",
    last_day_before_reminder: "締切当日・通知前", last_day_after_reminder: "締切当日・通知後",
  },
  via: {
    guaranteed: "最低1回の保証", distribution: "残り枠の配分", overflow: "他学年の余り枠",
    manager: "マネージャー", grade3: "3年生全通し（旧）", manual: "手作業",
  },
  kind: { vote_started: "受付開始", vote_closing: "締切当日", published: "結果の公開", republished: "参加日の変更" },
};

const DELIVERY = [
  { key: "sent", label: "届いた", color: "#0aac23" },
  { key: "pending", label: "送信待ち", color: "#b4b4b4" },
  { key: "expired", label: "端末が無効", color: "#fbb315" },
  { key: "failed", label: "失敗", color: "#dc3c3d" },
] as const;

const LEVEL: Record<SignalLevel, { label: string; className: string }> = {
  critical: { label: "要対応", className: "bg-red-600 text-white" },
  serious: { label: "注意", className: "bg-orange-400 text-gray-950" },
  warning: { label: "確認", className: "bg-amber-400 text-gray-950" },
  info: { label: "参考", className: "bg-gray-200 text-gray-700" },
  good: { label: "良好", className: "bg-green-600 text-white" },
};

const fmtPct = (v: number | null) => (v == null ? "—" : `${v}%`);

export default function AdminDashboardPage() {
  const { user, isLoading } = useRequireRepresentative();
  const { data, error, isLoading: loading, mutate } = useApi<UsageMetrics>(
    user?.role === "representative" ? "/v1/usage-metrics" : null,
  );

  if (isLoading || !user || user.role !== "representative") return <Loading />;

  return (
    <>
      <AdminHeader title="利用状況" />
      <main className="space-y-4 px-4 py-4">
        {loading ? <Loading /> : error ? (
          <ErrorMessage message="データの取得に失敗しました" onRetry={() => mutate()} />
        ) : data ? <Dashboard data={data} onReload={() => mutate()} /> : null}
      </main>
    </>
  );
}

function Dashboard({ data: d, onReload }: { data: UsageMetrics; onReload: () => void }) {
  const m = d.members;
  const latest = latestStartedMonth(d);
  const opened7 = d.recency.filter((r) => r.bucket === "d1" || r.bucket === "d7").reduce((a, r) => a + r.n, 0);
  const months = [...d.months].sort((a, b) => b.year_month.localeCompare(a.year_month) || a.gender.localeCompare(b.gender));
  const byMonth = Array.from(new Set(months.map((r) => r.year_month)));
  const count = (rows: { n: number }[], key: string, value: string) =>
    rows.find((r) => (r as unknown as Record<string, string>)[key] === value)?.n ?? 0;

  return (
    <>
      <div className="flex items-center justify-between text-xs text-gray-500">
        <span>{new Date(d.generated_at).toLocaleString("ja-JP")} 時点</span>
        <button type="button" onClick={onReload} className="min-h-9 rounded-lg border border-gray-200 px-3 font-bold text-gray-700">
          再読み込み
        </button>
      </div>

      <Card title="改善のヒント">
        <ul className="space-y-2">
          {usageSignals(d).map((s) => (
            <li key={s.text} className="flex items-start gap-2 text-sm text-gray-900">
              <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${LEVEL[s.level].className}`}>
                {LEVEL[s.level].label}
              </span>
              <span>
                {s.text}
                {s.detail && <span className="block text-xs text-gray-500">{s.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid grid-cols-2 gap-3">
        <Tile label="投票できるメンバー" value={`${m.active}人`} sub={`男子 ${m.active_male}・女子 ${m.active_female}`} />
        <Tile label="承認待ち" value={`${m.pending}人`} sub={m.pending ? `最長 ${Math.floor(m.pending_oldest_days ?? 0)}日` : undefined} />
        <Tile label="7日以内に開いた人" value={fmtPct(pct(opened7, m.active))} sub={`${opened7}人`} />
        <Tile label="通知を受け取る人" value={fmtPct(pct(d.push.members_with_push, d.push.members))} sub={`${d.push.members_with_push}人`} />
        <Tile label="直近の投票率" value={fmtPct(latest ? voteRate(latest) : null)}
          sub={latest ? `${latest.year_month} ${GENDER_LABEL[latest.gender]}` : undefined} />
        <Tile label="30日以内の新規登録" value={`${m.registered_30d}人`} sub={`退会 ${m.withdrawn}人`} />
      </div>

      <Card title="月ごとの投票率">
        <Legend items={[{ label: "男子", color: SERIES.male }, { label: "女子", color: SERIES.female }]} />
        <div className="space-y-3">
          {byMonth.map((ymKey) => (
            <div key={ymKey}>
              <p className="mb-1 text-xs font-bold text-gray-700">{ymKey}</p>
              {(["male", "female"] as const).map((g) => {
                const row = months.find((r) => r.year_month === ymKey && r.gender === g);
                if (!row) return null;
                return <Bar key={g} label={GENDER_LABEL[g]} value={voteRate(row) ?? 0} max={100}
                  text={`${fmtPct(voteRate(row))}（${row.voters}/${row.eligible_now}人）`} color={SERIES[g]} />;
              })}
            </div>
          ))}
        </div>
        <TableView head={["月", "性別", "練習", "投票者", "1人あたり", "倍率", "抽選", "手作業", "0回"]}
          rows={months.map((r) => [r.year_month, GENDER_LABEL[r.gender], r.practices, r.voters,
            r.voters ? `${(r.votes / r.voters).toFixed(1)}日` : "—",
            r.capacity ? (r.votes / r.capacity).toFixed(2) : "—", `${r.executions}回`, r.manual, r.zero_wins])} />
      </Card>

      <BarCard title="どこから開いているか"
        rows={Object.keys(LABELS.open_mode).map((k) => ({ label: LABELS.open_mode[k], value: count(d.open_mode, "mode", k) }))} />
      <BarCard title="最後に開いた時期"
        rows={Object.keys(LABELS.recency).map((k) => ({ label: LABELS.recency[k], value: count(d.recency, "bucket", k) }))} />
      <BarCard title="初めて投票したタイミング" unit="件"
        rows={Object.keys(LABELS.timing).map((k) => ({ label: LABELS.timing[k], value: count(d.vote_timing, "bucket", k) }))} />
      <BarCard title="1人が投票した日数" unit="件"
        rows={d.votes_per_voter.map((r) => ({ label: `${r.days}日`, value: r.n }))} />

      <Card title="通知の配信結果">
        {d.deliveries.length ? <>
        <Legend items={DELIVERY.map((k) => ({ label: k.label, color: k.color }))} />
        <div className="space-y-2">
          {Object.keys(LABELS.kind).map((kind) => {
            const rows = d.deliveries.filter((r) => r.kind === kind);
            const total = rows.reduce((a, r) => a + r.n, 0);
            if (!total) return null;
            return (
              <div key={kind}>
                <div className="flex justify-between text-xs text-gray-600"><span>{LABELS.kind[kind]}</span><span>{total}件</span></div>
                <div className="mt-1 flex h-3 gap-0.5 overflow-hidden rounded">
                  {DELIVERY.map((k) => {
                    const n = rows.find((r) => r.status === k.key)?.n ?? 0;
                    return n ? <span key={k.key} title={`${k.label} ${n}件`} style={{ flex: `${n} 0 0`, background: k.color }} /> : null;
                  })}
                </div>
              </div>
            );
          })}
        </div>
        <TableView head={["種類", ...DELIVERY.map((k) => k.label)]}
          rows={Object.keys(LABELS.kind).map((kind) => [LABELS.kind[kind],
            ...DELIVERY.map((k) => d.deliveries.find((r) => r.kind === kind && r.status === k.key)?.n ?? 0)])} />
        </> : <Empty />}
      </Card>

      <BarCard title="通知を登録している端末" unit="台"
        rows={d.push_platform.map((r) => ({ label: `${r.platform}（${r.channel}）`, value: r.n }))} />
      <BarCard title="参加日の決まり方" unit="件"
        rows={d.assigned_via.map((r) => ({ label: LABELS.via[r.via] ?? r.via, value: r.n }))} />
      <BarCard title="学年ごとの選手の人数"
        rows={(["male", "female"] as const).flatMap((g) => [1, 2, 3].map((grade) => ({
          label: `${GENDER_LABEL[g]} ${grade}年`,
          value: d.by_grade.find((r) => r.gender === g && r.grade === grade)?.n ?? 0,
        })))} />
    </>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="mb-3 text-sm font-bold text-gray-900">{title}</h2>
      {children}
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
      {sub && <p className="text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="mb-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-600">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />{i.label}
        </span>
      ))}
    </div>
  );
}

function Bar({ label, value, max, text, color = BAR }: { label: string; value: number; max: number; text: string; color?: string }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-center gap-2 py-0.5">
      <span className="truncate text-xs text-gray-600">{label}</span>
      <div className="flex items-center gap-2">
        <div className="h-3 flex-1">
          <div className="h-full rounded-r" style={{ width: `${max ? (value / max) * 100 : 0}%`, minWidth: value ? 3 : 0, background: color }} />
        </div>
        <span className="w-24 shrink-0 text-right text-xs tabular-nums text-gray-700">{text}</span>
      </div>
    </div>
  );
}

function BarCard({ title, rows, unit = "人" }: { title: string; rows: { label: string; value: number }[]; unit?: string }) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <Card title={title}>
      {total ? rows.map((r) => (
        <Bar key={r.label} label={r.label} value={r.value} max={max} text={`${r.value}${unit} ${fmtPct(pct(r.value, total))}`} />
      )) : <Empty />}
    </Card>
  );
}

function TableView({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-xs font-bold text-gray-500">表で見る</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead><tr>{head.map((h) => <th key={h} className="whitespace-nowrap px-1.5 py-1 text-right font-semibold text-gray-500 first:text-left">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-gray-100">
                {r.map((v, j) => <td key={j} className="whitespace-nowrap px-1.5 py-1 text-right text-gray-700 first:text-left">{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Empty() {
  return <p className="py-2 text-xs text-gray-500">データがありません</p>;
}
