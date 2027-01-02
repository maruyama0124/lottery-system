"use client";

// 利用状況の画面の「API と設計」。よく呼ばれる API、画面ごとの比較、設計の改善案、API ごとの解説
import { useEffect, useState } from "react";
import {
  API_DOCS, IMPROVEMENTS, SCALE_LABEL, SCREENS, apiKey, screenNumbers,
  type ApiDoc, type ScaleLevel, type ScreenDoc,
} from "@/lib/api-catalog";
import type { RouteLoad } from "@/types/api";

const BAR = "#257de0";
const PARAM_LABEL: Record<string, string> = { pm_id: "月", practice_id: "練習日", user_id: "メンバー" };
/** パスの ID の部分を、何の ID かの日本語にする */
export const readablePath = (key: string) => key.replace(/\{(\w+)\}/g, (_, k: string) => `{${PARAM_LABEL[k] ?? k}}`);
export const apiTitle = (key: string) => API_DOCS[key]?.title ?? "（解説なし）";

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}秒` : `${Math.round(v)}ms`);

export const SCALE_STYLE: Record<ScaleLevel, string> = {
  ok: "bg-green-50 text-green-800 border-green-200",
  watch: "bg-amber-50 text-amber-900 border-amber-300",
  act: "bg-red-50 text-red-800 border-red-300",
};

export function ScaleBadge({ level }: { level: ScaleLevel }) {
  return (
    <span className={`inline-block shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold ${SCALE_STYLE[level]}`}>
      {SCALE_LABEL[level]}
    </span>
  );
}

export function ApiDesignSection({ routes, days, onSelect }: {
  routes: RouteLoad[]; days: number; onSelect: (key: string) => void;
}) {
  return (
    <section className="space-y-5">
      <h2 className="pt-4 text-lg font-bold text-gray-900">API と設計</h2>
      <Card title={`よく呼ばれる API（直近${days}日）`}>
        <div className="grid grid-cols-2 gap-8">
          <Ranking label="メンバー" routes={routes} pick={(r) => r.member_count} onSelect={onSelect} />
          <Ranking label="代表" routes={routes} pick={(r) => r.representative_count} onSelect={onSelect} />
        </div>
      </Card>
      <Card title="画面ごとに見る（画面ごとに1本の API にまとめた場合との比較）">
        <ScreenTable routes={routes} onSelect={onSelect} />
      </Card>
      <Card title="設計の改善案">
        <ImprovementList onSelect={onSelect} />
      </Card>
    </section>
  );
}

function Ranking({ label, routes, pick, onSelect }: {
  label: string; routes: RouteLoad[]; pick: (r: RouteLoad) => number; onSelect: (key: string) => void;
}) {
  const rows = routes.map((r) => ({ key: apiKey(r), n: pick(r) })).filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n).slice(0, 8);
  const total = routes.reduce((a, r) => a + pick(r), 0);
  const max = rows[0]?.n ?? 0;
  return (
    <div>
      <h3 className="mb-2 flex items-baseline gap-2 text-sm font-bold text-gray-900">
        {label}<span className="text-xs font-normal text-gray-500">合計 {total.toLocaleString()}回</span>
      </h3>
      {rows.length ? (
        <ol className="space-y-1">
          {rows.map((r, i) => (
            <li key={r.key}>
              <button type="button" onClick={() => onSelect(r.key)}
                className="grid w-full grid-cols-[1.5rem_1fr_9rem_4.5rem] items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-gray-50">
                <span className="text-right tabular-nums text-gray-400">{i + 1}</span>
                <span className="min-w-0">
                  <span className="block truncate font-bold text-gray-900">{apiTitle(r.key)}</span>
                  <span className="block truncate text-xs text-gray-500">{API_DOCS[r.key]?.screens[0] ?? readablePath(r.key)}</span>
                </span>
                <span className="h-3">
                  <span className="block h-full rounded-r" style={{ width: `${(r.n / max) * 100}%`, minWidth: 3, background: BAR }} />
                </span>
                <span className="text-right tabular-nums text-gray-700">{r.n.toLocaleString()}回</span>
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="py-2 text-sm text-gray-500">この期間の記録はありません</p>}
    </div>
  );
}

function ScreenTable({ routes, onSelect }: { routes: RouteLoad[]; onSelect: (key: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b border-gray-200 text-xs text-gray-500">
            {["画面", "使う人", "ブラウザからの通信", "バックエンドへの呼び出し", "DB への問い合わせ（今 → まとめた場合）", "減る回数", "判定"].map((h, i) => (
              <th key={h} className={`whitespace-nowrap px-3 py-2 font-semibold ${i < 2 || i === 6 ? "text-left" : "text-right"}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SCREENS.map((s) => {
            const n = screenNumbers(s, routes);
            const isOpen = open === s.name;
            return [
              <tr key={s.name} onClick={() => setOpen(isOpen ? null : s.name)}
                className="cursor-pointer border-b border-gray-100 hover:bg-gray-50">
                <td className="whitespace-nowrap px-3 py-2 font-bold text-gray-900">
                  <span className="mr-1.5 inline-block w-3 text-gray-400">{isOpen ? "▾" : "▸"}</span>{s.name}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-gray-700">{s.who}</td>
                <td className="px-3 py-2 text-right text-gray-700">{s.browser.requests}本</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-gray-700">{n.calls}本（{n.waves}段）→ 1本</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-gray-700">
                  {n.now}回 → {n.after}回{n.estimated && <span className="ml-1 text-xs text-gray-400">目安</span>}
                </td>
                <td className={`px-3 py-2 text-right ${n.saved >= 5 ? "font-bold text-gray-900" : "text-gray-700"}`}>{n.saved ? `−${n.saved}回` : "—"}</td>
                <td className="px-3 py-2"><ScaleBadge level={s.verdict.level} /></td>
              </tr>,
              isOpen && (
                <tr key={`${s.name}-open`} className="border-b border-gray-100 bg-gray-50/60">
                  <td colSpan={7} className="px-6 py-4">
                    <ScreenDetail s={s} onSelect={onSelect} />
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-gray-500">
        DB への問い合わせは、この期間に記録された API ごとの回数（中央値）の合計。記録のない API はコードから数えた回数を使い「目安」と付けた。
        まとめた場合の回数は、同じものを読み直している回数を引いた見積もり。
      </p>
    </div>
  );
}

function ScreenDetail({ s, onSelect }: { s: ScreenDoc; onSelect: (key: string) => void }) {
  return (
    <div className="grid grid-cols-[1fr_1fr] gap-6 text-sm">
      <div>
        <p className="mb-2 text-gray-700">{s.browser.note}</p>
        <ol className="space-y-2">
          {s.waves.map((wave, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-1 shrink-0 rounded bg-gray-200 px-1.5 text-[11px] font-bold text-gray-700">{i + 1}段目</span>
              <span className="flex flex-wrap gap-1.5">
                {wave.map((c, j) => (
                  <button key={j} type="button" onClick={() => onSelect(c.api)}
                    className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-left hover:border-brand-500 hover:bg-brand-50">
                    <span className="font-bold text-gray-900">{apiTitle(c.api)}</span>
                    {c.when && <span className="ml-1 text-xs text-gray-500">（{c.when}）</span>}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-gray-500">同じ段の API は同時に呼ぶ。段が変わると、前の段の応答を待ってから呼ぶ。</p>
      </div>
      <div>
        <h4 className="mb-1 text-xs font-bold text-gray-500">1本にまとめると読まなくて済むもの</h4>
        {s.duplicates.length ? (
          <ul className="mb-3 space-y-0.5">
            {s.duplicates.map((d) => <li key={d.what} className="text-gray-700">{d.what}<span className="ml-2 tabular-nums text-gray-500">{d.times}回</span></li>)}
          </ul>
        ) : <p className="mb-3 text-gray-500">なし</p>}
        <h4 className="mb-1 text-xs font-bold text-gray-500">判定</h4>
        <p className="text-gray-900">{s.verdict.text}</p>
      </div>
    </div>
  );
}

function ImprovementList({ onSelect }: { onSelect: (key: string) => void }) {
  const order: ScaleLevel[] = ["act", "ok", "watch"];
  const heading: Record<ScaleLevel, string> = {
    act: "今片付けられるもの", ok: "やってもよいが、このサービスでは急がないもの", watch: "規模が大きくなったら見直すもの",
  };
  return (
    <div className="space-y-5">
      {order.map((level) => (
        <div key={level}>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-bold text-gray-900"><ScaleBadge level={level} />{heading[level]}</h3>
          <div className="grid grid-cols-2 gap-3">
            {IMPROVEMENTS.filter((x) => x.level === level).map((x) => (
              <div key={x.title} className="rounded-xl border border-gray-200 p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-bold text-gray-900">{x.title}</p>
                  <span className="shrink-0 whitespace-nowrap text-xs text-gray-500">手間 {x.effort}</span>
                </div>
                <dl className="mt-2 grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 text-sm">
                  <dt className="text-xs font-bold text-gray-500">今</dt><dd className="text-gray-700">{x.now}</dd>
                  <dt className="text-xs font-bold text-gray-500">やると</dt><dd className="text-gray-700">{x.effect}</dd>
                  <dt className="text-xs font-bold text-gray-500">規模の目安</dt><dd className="text-gray-900">{x.scale}</dd>
                </dl>
                {x.apis.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {x.apis.map((k) => (
                      <button key={k} type="button" onClick={() => onSelect(k)}
                        className="rounded-md border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-xs text-gray-700 hover:border-brand-500">
                        {apiTitle(k)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------- API の詳細 (右から出るパネル) ----------
export function ApiDetail({ apiKey: key, routes, days, onClose, onSelect }: {
  apiKey: string | null; routes: RouteLoad[]; days: number; onClose: () => void; onSelect: (key: string) => void;
}) {
  useEffect(() => {
    if (!key) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, onClose]);
  if (!key) return null;
  const doc: ApiDoc | undefined = API_DOCS[key];
  const r = routes.find((x) => apiKey(x) === key);
  const screens = SCREENS.filter((s) => s.waves.flat().some((c) => c.api === key));
  const ideas = IMPROVEMENTS.filter((x) => x.apis.includes(key));
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/20" onClick={onClose}>
      <aside role="dialog" aria-label={doc?.title ?? key} onClick={(e) => e.stopPropagation()}
        className="h-full w-[560px] overflow-y-auto bg-white p-6 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold text-gray-900">{doc?.title ?? "（解説なし）"}</h2>
            <p className="mt-0.5 break-all font-mono text-xs text-gray-500">{readablePath(key)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="閉じる"
            className="rounded-lg border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-50">閉じる</button>
        </div>
        {doc ? (
          <div className="mt-4 space-y-5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {doc.who.map((w) => <span key={w} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-bold text-gray-700">{w}</span>)}
              <ScaleBadge level={doc.scale.level} />
            </div>
            <Block title="何をするか"><p className="text-gray-900">{doc.what}</p></Block>
            <Block title="呼ばれる画面">
              <ul className="list-disc space-y-0.5 pl-5 text-gray-900">{doc.screens.map((s) => <li key={s}>{s}</li>)}</ul>
            </Block>
            <Block title={`実際の数字（直近${days}日）`}>
              {r ? (
                <div className="grid grid-cols-4 gap-2">
                  <Stat label="回数" value={`${r.count.toLocaleString()}回`} />
                  <Stat label="ふだんの時間" value={ms(r.total_ms_median)} />
                  <Stat label="遅いとき" value={ms(r.total_ms_p95)} />
                  <Stat label="DB への問い合わせ" value={`${r.db_count_median}回`} />
                  <p className="col-span-4 text-xs text-gray-500">
                    メンバー {r.member_count}回・代表 {r.representative_count}回・自動 {r.auto_count}回・ログイン前 {r.anonymous_count}回
                    {r.errors > 0 && <span className="ml-2 font-bold text-red-600">エラー {r.errors}回</span>}
                  </p>
                </div>
              ) : <p className="text-gray-500">この期間には呼ばれていない。DB への問い合わせはコードから数えて約{doc.queries}回</p>}
            </Block>
            {(doc.reads?.length || doc.writes?.length) ? (
              <Block title="データの流れ">
                <ul className="space-y-1">
                  {doc.reads?.map((x) => <li key={x} className="flex gap-2"><Tag kind="r" />{x}</li>)}
                  {doc.writes?.map((x) => <li key={x} className="flex gap-2"><Tag kind="w" />{x}</li>)}
                </ul>
              </Block>
            ) : null}
            {doc.mechanisms?.length ? (
              <Block title="効いているインデックス・制約・ロック">
                <ul className="list-disc space-y-0.5 pl-5 text-gray-900">{doc.mechanisms.map((m) => <li key={m}>{m}</li>)}</ul>
              </Block>
            ) : null}
            {doc.risks?.length ? (
              <Block title="起こりうること">
                <div className="space-y-2">
                  {doc.risks.map((x) => (
                    <div key={x.if} className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                      <p className="text-gray-900"><b>もし</b> {x.if}</p>
                      <p className="mt-0.5 text-gray-900"><b>すると</b> {x.then}</p>
                      <p className="mt-0.5 text-gray-900"><b>対策</b> {x.fix}</p>
                    </div>
                  ))}
                </div>
              </Block>
            ) : null}
            <Block title="規模の目安"><p className="text-gray-900">{doc.scale.text}</p></Block>
            {(doc.idea || ideas.length > 0) && (
              <Block title="改善案">
                {doc.idea && <p className="text-gray-900">{doc.idea}</p>}
                {ideas.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-gray-700">
                    {ideas.map((x) => <li key={x.title} className="flex items-center gap-2"><ScaleBadge level={x.level} />{x.title}</li>)}
                  </ul>
                )}
              </Block>
            )}
            {screens.length > 0 && (
              <Block title="この API を呼ぶ画面の比較">
                <ul className="space-y-1">
                  {screens.map((s) => {
                    const n = screenNumbers(s, routes);
                    const others = s.waves.flat().filter((c) => c.api !== key);
                    return (
                      <li key={s.name} className="text-gray-900">
                        <b>{s.name}</b>
                        <span className="ml-2 text-xs text-gray-500">API {n.calls}本・DB {n.now}回 → まとめると {n.after}回</span>
                        {others.length > 0 && (
                          <span className="mt-0.5 flex flex-wrap gap-1">
                            {others.map((c, i) => (
                              <button key={i} type="button" onClick={() => onSelect(c.api)}
                                className="rounded-md border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-xs text-gray-700 hover:border-brand-500">
                                {apiTitle(c.api)}
                              </button>
                            ))}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Block>
            )}
          </div>
        ) : <p className="mt-4 text-sm text-gray-500">この API の解説はまだない（src/lib/api-catalog.ts に足す）</p>}
      </aside>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-bold text-gray-500">{title}</h3>
      {children}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-gray-200 p-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className="text-base font-bold tabular-nums text-gray-900">{value}</p>
    </div>
  );
}

function Tag({ kind }: { kind: "r" | "w" }) {
  return kind === "r"
    ? <span className="mt-0.5 h-fit shrink-0 rounded bg-blue-600 px-1.5 text-[11px] font-bold text-white">読む</span>
    : <span className="mt-0.5 h-fit shrink-0 rounded bg-amber-700 px-1.5 text-[11px] font-bold text-white">書く</span>;
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <h3 className="mb-4 text-sm font-bold text-gray-900">{title}</h3>
      {children}
    </section>
  );
}
