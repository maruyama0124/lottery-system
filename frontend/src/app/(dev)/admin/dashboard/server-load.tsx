"use client";

// 利用状況の画面の「サーバーの負荷」。Render の CPU・メモリ・リクエスト数 (直近7日) と、操作の記録 (api_request_logs。90日まで残る) の集計
import { useMemo, useState } from "react";
import type { RecentRequest, RouteLoad, ServerLoad } from "@/types/api";

const BAR = "#257de0";
const MB = 1024 * 1024;

const ROUTE_LABEL: Record<string, string> = {
  "GET /users/me": "ログインの確認（どの画面も最初に行う）",
  "GET /push/config": "通知の準備（通知の案内・設定を開いたとき）",
  "POST /users/me/open": "アプリを開いた記録",
  "GET /practice-months": "月の一覧（ホームと管理画面で共用）",
  "GET /practice-months/{pm_id}": "月の練習日程（ホームと管理画面で共用）",
  "GET /practice-months/{pm_id}/votes/me": "ホーム: 自分の投票の読み込み",
  "PUT /practice-months/{pm_id}/votes/me": "ホーム: 投票の保存",
  "GET /practice-months/{pm_id}/results/me": "ホーム: 自分の参加日",
  "GET /practice-months/{pm_id}/participation": "ホーム: 参加表",
  "PUT /users/me/push-subscription": "通知をオンにする",
  "POST /users/me/push-subscription/delete": "通知をオフにする",
  "DELETE /users/me": "退会",
  "POST /auth/line/login": "LINE でログイン",
  "POST /auth/apple/login": "Apple でログイン",
  "POST /auth/line/register": "LINE で新規登録",
  "POST /auth/apple/register": "Apple で新規登録",
  "POST /practice-months/batch": "管理 日程: 月の作成",
  "PUT /practice-months/{pm_id}": "管理 日程: 受付期間の変更",
  "POST /practices/batch": "管理 日程: 練習日の追加",
  "GET /practices/suggestions": "管理 日程: 練習日の候補",
  "DELETE /practices/{practice_id}": "管理 日程: 練習日の削除",
  "GET /practices/{practice_id}/genders": "管理 日程: 男女の設定の読み込み",
  "PUT /practices/{practice_id}/genders": "管理 日程: 男女の設定の保存",
  "GET /practice-months/{pm_id}/vote-summary": "管理 抽選: 投票の集計",
  "PUT /practice-months/{pm_id}/quotas": "管理 抽選: 参加人数枠の保存",
  "POST /practice-months/{pm_id}/lottery": "管理 抽選: 抽選の実行",
  "GET /practice-months/{pm_id}/executions": "管理 抽選: 抽選の履歴",
  "GET /practice-months/{pm_id}/results": "管理 結果: 全員の結果",
  "PUT /practice-months/{pm_id}/assignments": "管理 結果: 微調整の保存",
  "POST /practice-months/{pm_id}/publish": "管理 結果: 公開",
  "GET /users": "管理: メンバー一覧",
  "PUT /users/{user_id}/role": "管理: 代表の任命",
  "DELETE /users/{user_id}": "管理: メンバーの削除",
  "POST /internal/notifications/run": "通知の定期送信（自動）",
  "GET /usage-metrics": "利用状況: 全体の数字",
  "GET /usage-metrics/server": "利用状況: サーバーの負荷",
  "GET /usage-metrics/people": "利用状況: メンバーの数字",
};

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}秒` : `${Math.round(v)}ms`);

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

const period = (d: ServerLoad) => (d.since ? `${fmtTime(d.since)} から` : `直近${d.days}日の記録なし`);

export const PERIODS = [1, 7, 30, 90] as const;

export function ServerLoadSection({ data, days, onDaysChange }: {
  data: ServerLoad; days: number; onDaysChange: (days: number) => void;
}) {
  const r = data.render;
  const cpuMax = r ? Math.max(...r.cpu.map((p) => p.v), 0) : 0;
  const cpuAvg = r && r.cpu.length ? r.cpu.reduce((a, p) => a + p.v, 0) / r.cpu.length : 0;
  const memMax = r ? Math.max(...r.memory.map((p) => p.v), 0) : 0;
  const reqTotal = r ? r.requests.reduce((a, p) => a + Object.values(p.by_status).reduce((x, y) => x + y, 0), 0) : 0;
  const req5xx = r ? r.requests.reduce((a, p) => a + Object.entries(p.by_status)
    .filter(([code]) => code.startsWith("5")).reduce((x, [, n]) => x + n, 0), 0) : 0;
  const pctOf = (v: number, limit: number | null) => (limit ? `${((v / limit) * 100).toFixed(1)}%` : "—");

  return (
    <section className="space-y-5">
      <div className="flex items-center gap-4 pt-4">
        <h2 className="text-lg font-bold text-gray-900">サーバーの負荷</h2>
        <select value={days} onChange={(e) => onDaysChange(Number(e.target.value))}
          className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm">
          {PERIODS.map((d) => <option key={d} value={d}>直近{d}日</option>)}
        </select>
      </div>

      {r ? (
        <>
          <div className="grid grid-cols-4 gap-4">
            <Tile label={`CPU の最大 (${r.days}日)`} value={pctOf(cpuMax, r.cpu_limit)}
              sub={`平均 ${pctOf(cpuAvg, r.cpu_limit)}・上限 ${r.cpu_limit ?? "—"} コア`} />
            <Tile label={`メモリの最大 (${r.days}日)`} value={`${Math.round(memMax / MB)}MB`}
              sub={`上限 ${r.memory_limit ? Math.round(r.memory_limit / MB) : "—"}MB・${pctOf(memMax, r.memory_limit)}`} />
            <Tile label="今のメモリ" value={data.memory_mb != null ? `${Math.round(data.memory_mb)}MB` : "—"} />
            <Tile label={`リクエスト (${r.days}日)`} value={`${reqTotal.toLocaleString()}件`}
              sub={`500番台 ${req5xx}件`} alert={req5xx > 0} />
          </div>
          <div className="grid grid-cols-3 gap-5">
            <Card title="CPU (1時間平均・上限に対する割合)">
              <Columns points={r.cpu.map((p) => ({ t: p.t, v: r.cpu_limit ? (p.v / r.cpu_limit) * 100 : 0 }))}
                format={(v) => `${v.toFixed(2)}%`} />
            </Card>
            <Card title="メモリ (1時間の最大)">
              <Columns points={r.memory.map((p) => ({ t: p.t, v: p.v / MB }))} format={(v) => `${Math.round(v)}MB`} />
            </Card>
            <Card title="リクエスト数 (1時間ごと)">
              <Columns
                points={r.requests.map((p) => ({ t: p.t, v: Object.values(p.by_status).reduce((x, y) => x + y, 0) }))}
                format={(v) => `${v}件`} />
            </Card>
          </div>
        </>
      ) : data.render_error ? (
        <Card title="Render の数字">
          <p className="text-sm text-gray-500">{data.render_error}</p>
        </Card>
      ) : null}

      <Card title={`操作ごとの処理時間（${period(data)}）`}>
        <RouteTable routes={data.routes} />
      </Card>

      <Card title={`誰がいつ何をしたか（${period(data)}・新しい順）`}>
        <RecentTable rows={data.recent} />
      </Card>
    </section>
  );
}

const GENDER = { male: "男子", female: "女子" } as const;
const who = (r: RecentRequest) => (r.name ? `${r.name}（${r.gender ? GENDER[r.gender] : ""}${r.grade}年）` : "ログイン前");
const label = (r: { method: string; route: string }) => ROUTE_LABEL[`${r.method} ${r.route}`] ?? "その他";

function RecentTable({ rows }: { rows: RecentRequest[] }) {
  const [person, setPerson] = useState("all");
  const [op, setOp] = useState("all");
  const [slowOnly, setSlowOnly] = useState(false);
  const people = useMemo(() => Array.from(new Set(rows.map(who))).sort((a, b) => a.localeCompare(b, "ja")), [rows]);
  const ops = useMemo(() => Array.from(new Set(rows.map(label))).sort((a, b) => a.localeCompare(b, "ja")), [rows]);
  const shown = rows.filter((r) => (person === "all" || who(r) === person) && (op === "all" || label(r) === op)
    && (!slowOnly || r.total_ms >= 1000)).slice(0, 300);
  if (!rows.length) return <p className="py-2 text-sm text-gray-500">データがありません</p>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <select value={person} onChange={(e) => setPerson(e.target.value)} className="rounded-lg border border-gray-300 bg-white px-2 py-1.5">
          <option value="all">全員</option>
          {people.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select value={op} onChange={(e) => setOp(e.target.value)} className="rounded-lg border border-gray-300 bg-white px-2 py-1.5">
          <option value="all">すべての操作</option>
          {ops.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <label className="inline-flex items-center gap-1.5 text-gray-700">
          <input type="checkbox" checked={slowOnly} onChange={(e) => setSlowOnly(e.target.checked)} />1秒以上だけ
        </label>
        <span className="ml-auto text-gray-500">{shown.length}件</span>
      </div>
      <div className="max-h-[480px] overflow-y-auto">
        <table className="w-full text-sm tabular-nums">
          <thead className="sticky top-0 bg-white">
            <tr className="border-b border-gray-200 text-xs text-gray-500">
              {["日時", "誰が", "画面・操作", "かかった時間", "DB の待ち", "DB への問い合わせ", "サーバーの計算", "結果"].map((h, i) => (
                <th key={h} className={`whitespace-nowrap px-3 py-2 font-semibold ${i < 3 ? "text-left" : "text-right"}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                <td className="whitespace-nowrap px-3 py-1.5 text-gray-700">{new Date(r.at).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-gray-900">{who(r)}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-gray-900">{label(r)}</td>
                <td className={`px-3 py-1.5 text-right ${r.total_ms >= 1000 ? "font-bold text-red-600" : "text-gray-700"}`}>{ms(r.total_ms)}</td>
                <Num v={ms(r.db_ms)} />
                <Num v={`${r.db_count}回`} />
                <Num v={ms(r.cpu_ms)} />
                <td className={`px-3 py-1.5 text-right ${r.status >= 500 ? "font-bold text-red-600" : "text-gray-700"}`}>{r.status >= 500 ? "エラー" : r.status >= 400 ? "失敗" : "成功"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RouteTable({ routes }: { routes: RouteLoad[] }) {
  if (!routes.length) return <p className="py-2 text-sm text-gray-500">データがありません</p>;
  const maxTotal = Math.max(...routes.map((r) => r.total_ms_median), 1);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-gray-200 text-xs text-gray-500">
            {["画面・操作", "回数", "ふだんの時間", "", "遅いとき", "DB の待ち", "DB への問い合わせ", "サーバーの計算", "エラー"].map((h, i) => (
              <th key={i} className={`whitespace-nowrap px-3 py-2 font-semibold ${i === 0 || i === 3 ? "text-left" : "text-right"}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {routes.map((r) => {
            const key = `${r.method} ${r.route}`;
            return (
              <tr key={key} className="border-b border-gray-100 last:border-0 hover:bg-gray-50">
                <td className="px-3 py-2">
                  <span className="text-gray-900" title={key}>{ROUTE_LABEL[key] ?? "その他"}</span>
                </td>
                <Num v={r.count.toLocaleString()} />
                <Num v={ms(r.total_ms_median)} />
                <td className="w-40 px-3 py-2">
                  <div className="flex h-3 overflow-hidden rounded-r" style={{ width: `${(r.total_ms_median / maxTotal) * 100}%` }}
                    title={`DB ${r.db_ms_median}ms / 全体 ${r.total_ms_median}ms`}>
                    <span style={{ flex: `${Math.min(r.db_ms_median, r.total_ms_median)} 0 0`, background: BAR }} />
                    <span style={{ flex: `${Math.max(r.total_ms_median - r.db_ms_median, 0)} 0 0`, background: "#9fc6f2" }} />
                  </div>
                </td>
                <Num v={ms(r.total_ms_p95)} />
                <Num v={ms(r.db_ms_median)} />
                <Num v={`${r.db_count_median}回`} />
                <Num v={ms(r.cpu_ms_median)} />
                <td className={`px-3 py-2 text-right ${r.errors ? "font-bold text-red-600" : "text-gray-700"}`}>{r.errors}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mt-3 flex gap-4 text-xs text-gray-600">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BAR }} />DB の待ち時間</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: "#9fc6f2" }} />それ以外</span>
      </div>
    </div>
  );
}

/** 1時間ごとの縦棒。ホバーで時刻と値を出す */
function Columns({ points, format }: { points: { t: string; v: number }[]; format: (v: number) => string }) {
  if (!points.length) return <p className="py-2 text-sm text-gray-500">データがありません</p>;
  const max = Math.max(...points.map((p) => p.v), 0);
  return (
    <div>
      <div className="flex items-baseline justify-between text-[11px] text-gray-400">
        <span>最大 {format(max)}</span>
      </div>
      <div className="mt-1 flex h-32 items-end gap-px border-b border-gray-300">
        {points.map((p) => (
          <div key={p.t} className="group relative flex h-full flex-1 items-end" title={`${fmtTime(p.t)} ${format(p.v)}`}>
            <div className="w-full rounded-t-sm group-hover:opacity-70"
              style={{ height: `${max ? (p.v / max) * 100 : 0}%`, minHeight: p.v ? 1 : 0, background: BAR }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-gray-500">
        <span>{fmtTime(points[0].t)}</span>
        <span>{fmtTime(points[points.length - 1].t)}</span>
      </div>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <h3 className="mb-4 text-sm font-bold text-gray-900">{title}</h3>
      {children}
    </section>
  );
}

function Tile({ label, value, sub, alert }: { label: string; value: string; sub?: string; alert?: boolean }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`mt-1 text-3xl font-bold tabular-nums ${alert ? "text-red-600" : "text-gray-900"}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}

function Num({ v }: { v: string | number }) {
  return <td className="px-3 py-2 text-right text-gray-700">{v}</td>;
}
