"use client";

// 利用状況 — 開発者が PC で使われ方と改善点を確かめる画面。管理画面からのリンクは置かない。人数・件数だけを表示する
import { useState } from "react";
import Link from "next/link";
import { ErrorMessage } from "@/components/ui/error-message";
import { Loading } from "@/components/ui/loading";
import { useApi } from "@/hooks/use-api";
import { useRequireRepresentative } from "@/hooks/use-auth";
import {
  GENDER_LABEL, latestStartedMonth, pct, usageSignals, voteRate, type SignalLevel,
} from "@/lib/usage-signals";
import type { ServerLoad, UsageMetrics, UsagePeople } from "@/types/api";
import { GradeTable, LotteryLog, MemberTable, SignalNames } from "./people";
import { ServerLoadSection } from "./server-load";
import { ApiDesignSection, ApiDetail } from "./api-design";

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

export default function DashboardPage() {
  const { user, isLoading } = useRequireRepresentative();
  const { data, error, isLoading: loading, mutate } = useApi<UsageMetrics>(
    user?.role === "representative" ? "/v1/usage-metrics" : null,
  );
  const [days, setDays] = useState(7);
  const server = useApi<ServerLoad>(user?.role === "representative" ? `/v1/usage-metrics/server?days=${days}` : null);
  const people = useApi<UsagePeople>(user?.role === "representative" ? "/v1/usage-metrics/people" : null);
  const reload = () => { mutate(); server.mutate(); people.mutate(); };
  const [selectedApi, setSelectedApi] = useState<string | null>(null);

  if (isLoading || !user || user.role !== "representative") return <Loading />;

  return (
    <div className="mx-auto max-w-[1400px] px-8 py-6">
      <header className="mb-6 flex items-center gap-4">
        <h1 className="text-2xl font-bold text-gray-900">利用状況</h1>
        {data && <span className="text-sm text-gray-500">{new Date(data.generated_at).toLocaleString("ja-JP")} 時点</span>}
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={reload}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50">
            再読み込み
          </button>
          <Link href="/admin" className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50">
            管理画面
          </Link>
        </div>
      </header>
      {loading ? <Loading /> : error ? (
        <ErrorMessage message="データの取得に失敗しました" onRetry={() => mutate()} />
      ) : data ? <Dashboard data={data} people={people.data} /> : null}
      {data && people.data && <PeopleSections people={people.data} now={Date.parse(data.generated_at)} />}
      {people.error && <div className="mt-5"><ErrorMessage message="メンバーごとの数字を取得できませんでした" onRetry={() => people.mutate()} /></div>}
      {server.data && <div className="mt-5"><ServerLoadSection data={server.data} days={days} onDaysChange={setDays} onSelect={setSelectedApi} /></div>}
      {server.error && <div className="mt-5"><ErrorMessage message="サーバーの負荷を取得できませんでした" onRetry={() => server.mutate()} /></div>}
      {server.data && <div className="mt-5"><ApiDesignSection routes={server.data.routes} days={days} onSelect={setSelectedApi} /></div>}
      <ApiDetail apiKey={selectedApi} routes={server.data?.routes ?? []} days={days}
        onClose={() => setSelectedApi(null)} onSelect={setSelectedApi} />
    </div>
  );
}

function PeopleSections({ people, now }: { people: UsagePeople; now: number }) {
  return (
    <div className="mt-5 space-y-5">
      <h2 className="pt-4 text-lg font-bold text-gray-900">メンバーの利用状況</h2>
      <Card title="学年ごと"><GradeTable people={people} now={now} /></Card>
      <Card title="メンバーごと"><MemberTable people={people} now={now} /></Card>
      <Card title="抽選の記録"><LotteryLog people={people} /></Card>
    </div>
  );
}

function Dashboard({ data: d, people }: { data: UsageMetrics; people?: UsagePeople }) {
  const m = d.members;
  const latest = latestStartedMonth(d);
  const opened7 = d.recency.filter((r) => r.bucket === "d1" || r.bucket === "d7").reduce((a, r) => a + r.n, 0);
  const months = [...d.months].sort((a, b) => b.year_month.localeCompare(a.year_month) || a.gender.localeCompare(b.gender));
  const yms = Array.from(new Set(months.map((r) => r.year_month))).reverse();
  const count = (rows: { n: number }[], key: string, value: string) =>
    rows.find((r) => (r as unknown as Record<string, string>)[key] === value)?.n ?? 0;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-6 gap-4">
        <Tile label="投票できるメンバー" value={`${m.active}人`} sub={`男子 ${m.active_male}・女子 ${m.active_female}・マネージャー ${m.managers}`} />
        <Tile label="承認待ち" value={`${m.pending}人`} sub={m.pending ? `最長 ${Math.floor(m.pending_oldest_days ?? 0)}日` : undefined} />
        <Tile label="7日以内に開いた人" value={fmtPct(pct(opened7, m.active))} sub={`${opened7}人 / ${m.active}人`} />
        <Tile label="通知を受け取る人" value={fmtPct(pct(d.push.members_with_push, d.push.members))}
          sub={`${d.push.members_with_push}人 / ${d.push.members}人`} />
        <Tile label="直近の投票率" value={fmtPct(latest ? voteRate(latest) : null)}
          sub={latest ? `${latest.year_month} ${GENDER_LABEL[latest.gender]}` : undefined} />
        <Tile label="30日以内の新規登録" value={`${m.registered_30d}人`} sub={`退会 ${m.withdrawn}人・閲覧専用 ${m.observers}人`} />
      </div>

      <div className="grid grid-cols-3 gap-5">
        <Card title="改善のヒント">
          <ul className="space-y-3">
            {usageSignals(d).map((s) => (
              <li key={s.text} className="flex items-start gap-2 text-sm text-gray-900">
                <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${LEVEL[s.level].className}`}>
                  {LEVEL[s.level].label}
                </span>
                <span>
                  {s.text}
                  {s.detail && <span className="block text-xs text-gray-500">{s.detail}</span>}
                  {people && <SignalNames id={s.id} people={people} now={Date.parse(d.generated_at)} />}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="月ごとの投票率" className="col-span-2">
          <Legend items={[{ label: "男子", color: SERIES.male }, { label: "女子", color: SERIES.female }]} />
          <VoteRateChart months={months} yms={yms} />
        </Card>
      </div>

      <Card title="月ごとの内訳">
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="border-b border-gray-200 text-xs text-gray-500">
                {["月", "性別", "状態", "練習日", "定員", "投票者", "投票率", "1人あたり", "倍率", "抽選", "参加日", "手作業", "0回の人"].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-2 text-right font-semibold first:text-left [&:nth-child(2)]:text-left [&:nth-child(3)]:text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((r) => (
                <tr key={`${r.year_month}-${r.gender}`} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                  <td className="px-3 py-2 font-bold text-gray-900">{r.year_month}</td>
                  <td className="px-3 py-2 text-gray-700">{GENDER_LABEL[r.gender]}</td>
                  <td className="px-3 py-2 text-gray-700">{{ draft: "未抽選", drawn: "抽選済み", published: "公開済み" }[r.status as string] ?? r.status}</td>
                  <Num v={r.practices} />
                  <Num v={r.capacity ?? "—"} />
                  <Num v={`${r.voters} / ${r.eligible_now}`} />
                  <Num v={fmtPct(voteRate(r))} />
                  <Num v={r.voters ? `${(r.votes / r.voters).toFixed(1)}日` : "—"} />
                  <Num v={r.capacity ? (r.votes / r.capacity).toFixed(2) : "—"} />
                  <Num v={`${r.executions}回`} />
                  <Num v={r.assigned} />
                  <Num v={r.manual} />
                  <td className={`px-3 py-2 text-right ${r.zero_wins ? "font-bold text-red-600" : "text-gray-700"}`}>{r.zero_wins}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!months.length && <Empty />}
        </div>
      </Card>

      <div className="grid grid-cols-3 gap-5">
        <BarCard title="どこから開いているか"
          rows={Object.keys(LABELS.open_mode).map((k) => ({ label: LABELS.open_mode[k], value: count(d.open_mode, "mode", k) }))} />
        <BarCard title="最後に開いた時期"
          rows={Object.keys(LABELS.recency).map((k) => ({ label: LABELS.recency[k], value: count(d.recency, "bucket", k) }))} />
        <BarCard title="初めて投票したタイミング" unit="件"
          rows={Object.keys(LABELS.timing).map((k) => ({ label: LABELS.timing[k], value: count(d.vote_timing, "bucket", k) }))} />
        <BarCard title="1人が投票した日数" unit="件"
          rows={d.votes_per_voter.map((r) => ({ label: `${r.days}日`, value: r.n }))} />
        <BarCard title="参加日の決まり方" unit="件"
          rows={d.assigned_via.map((r) => ({ label: LABELS.via[r.via] ?? r.via, value: r.n }))} />
        <BarCard title="学年ごとの選手の人数"
          rows={(["male", "female"] as const).flatMap((g) => [1, 2, 3].map((grade) => ({
            label: `${GENDER_LABEL[g]} ${grade}年`,
            value: d.by_grade.find((r) => r.gender === g && r.grade === grade)?.n ?? 0,
          })))} />
        <Card title="通知の配信結果" className="col-span-2">
          {d.deliveries.length ? <>
            <Legend items={DELIVERY.map((k) => ({ label: k.label, color: k.color }))} />
            <div className="space-y-3">
              {Object.keys(LABELS.kind).map((kind) => {
                const rows = d.deliveries.filter((r) => r.kind === kind);
                const total = rows.reduce((a, r) => a + r.n, 0);
                if (!total) return null;
                return (
                  <div key={kind} className="grid grid-cols-[8rem_1fr_10rem] items-center gap-3 text-sm">
                    <span className="text-gray-600">{LABELS.kind[kind]}</span>
                    <div className="flex h-4 gap-0.5 overflow-hidden rounded">
                      {DELIVERY.map((k) => {
                        const n = rows.find((r) => r.status === k.key)?.n ?? 0;
                        return n ? <span key={k.key} title={`${k.label} ${n}件`} style={{ flex: `${n} 0 0`, background: k.color }} /> : null;
                      })}
                    </div>
                    <span className="text-right tabular-nums text-gray-700">
                      {total}件・届いた {fmtPct(pct(rows.find((r) => r.status === "sent")?.n ?? 0, total))}
                    </span>
                  </div>
                );
              })}
            </div>
          </> : <Empty />}
        </Card>
        <BarCard title="通知を登録している端末" unit="台"
          rows={d.push_platform.map((r) => ({ label: `${r.platform}（${r.channel}）`, value: r.n }))} />
      </div>
    </div>
  );
}

/** 月ごとに男女を並べた縦棒。0〜100% の1軸 */
function VoteRateChart({ months, yms }: { months: UsageMetrics["months"]; yms: string[] }) {
  if (!yms.length) return <Empty />;
  return (
    <div className="flex">
      <div className="flex h-56 flex-col justify-between pr-2 text-right text-[11px] text-gray-400">
        {[100, 75, 50, 25, 0].map((t) => <span key={t} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">{t}%</span>)}
      </div>
      <div className="flex-1">
        <div className="relative flex h-56 items-end gap-6 border-b border-gray-300">
          {[25, 50, 75, 100].map((t) => (
            <div key={t} className="pointer-events-none absolute inset-x-0 border-t border-gray-100" style={{ bottom: `${t}%` }} />
          ))}
          {yms.map((ym) => (
            <div key={ym} className="relative flex h-full flex-1 items-end justify-center gap-1">
              {(["male", "female"] as const).map((g) => {
                const r = months.find((x) => x.year_month === ym && x.gender === g);
                const v = r ? voteRate(r) : null;
                return (
                  <div key={g} className="flex h-full w-8 flex-col justify-end"
                    title={r ? `${ym} ${GENDER_LABEL[g]} ${fmtPct(v)}（${r.voters}/${r.eligible_now}人）` : undefined}>
                    {v != null && <span className="mb-1 text-center text-[11px] tabular-nums text-gray-700">{Math.round(v)}</span>}
                    <div className="rounded-t" style={{ height: `${v ?? 0}%`, background: SERIES[g] }} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex gap-6 pt-1">
          {yms.map((ym) => <span key={ym} className="flex-1 text-center text-xs text-gray-600">{ym}</span>)}
        </div>
      </div>
    </div>
  );
}

function Card({ title, className = "", children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={`rounded-xl border border-gray-200 bg-white p-5 ${className}`}>
      <h2 className="mb-4 text-sm font-bold text-gray-900">{title}</h2>
      {children}
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-1 text-3xl font-bold tabular-nums text-gray-900">{value}</p>
      {sub && <p className="mt-1 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

function Num({ v }: { v: string | number }) {
  return <td className="px-3 py-2 text-right text-gray-700">{v}</td>;
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />{i.label}
        </span>
      ))}
    </div>
  );
}

function BarCard({ title, rows, unit = "人" }: { title: string; rows: { label: string; value: number }[]; unit?: string }) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <Card title={title}>
      {total ? (
        <div className="space-y-1.5">
          {rows.map((r) => (
            <div key={r.label} className="grid grid-cols-[9rem_1fr_7rem] items-center gap-3 text-sm" title={`${r.label} ${r.value}${unit}`}>
              <span className="truncate text-gray-600">{r.label}</span>
              <div className="h-3.5">
                <div className="h-full rounded-r" style={{ width: `${max ? (r.value / max) * 100 : 0}%`, minWidth: r.value ? 3 : 0, background: BAR }} />
              </div>
              <span className="text-right tabular-nums text-gray-700">{r.value}{unit}<span className="ml-1.5 text-gray-400">{fmtPct(pct(r.value, total))}</span></span>
            </div>
          ))}
        </div>
      ) : <Empty />}
    </Card>
  );
}

function Empty() {
  return <p className="py-2 text-sm text-gray-500">データがありません</p>;
}
