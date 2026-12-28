"use client";

// メンバー管理 — 代表権限の付与・メンバーの削除 (D-080)
// 代表権限を付与できるのは2年生だけ。削除は学年を選んでから、その学年の一覧で行う。
// どちらも名前で絞り込める。男女共通の操作のため、男子・女子を分けて両方を表示する (D-068)。
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AdminHeader } from "@/components/admin/header";
import { useAdminGenderLock } from "@/components/admin/gender-scope";
import { SearchIcon, XIcon } from "@/components/ui/icons";
import { ErrorMessage } from "@/components/ui/error-message";
import { Loading } from "@/components/ui/loading";
import { apiClient, ApiClientError } from "@/lib/api-client";
import {
  REPRESENTATIVE_GRADE, groupByGender, removalCandidates, representativeCandidates,
} from "@/lib/member-admin";
import { useApi } from "@/hooks/use-api";
import { useRequireRepresentative } from "@/hooks/use-auth";
import type { RosterPage, UserProfile } from "@/types/api";

type Tab = "representative" | "remove";
type Action = { kind: Tab; user: UserProfile };

function errorMessage(err: unknown): string {
  return err instanceof ApiClientError ? err.error.message : "エラーが発生しました";
}

function Badge({ children, tone }: { children: React.ReactNode; tone: "brand" | "gray" | "amber" }) {
  const colors = {
    brand: "bg-brand-600 text-white",
    gray: "bg-gray-100 text-gray-600",
    amber: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  }[tone];
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${colors}`}>{children}</span>;
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
        <SearchIcon width={18} height={18} />
      </span>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="名前で検索"
        aria-label="名前で検索"
        className="w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="検索をクリア"
          className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100"
        >
          <XIcon width={16} height={16} />
        </button>
      )}
    </div>
  );
}

function MemberRow({
  member, selfId, kind, pending, busy, onSelect, onCancel, onConfirm,
}: {
  member: UserProfile;
  selfId: string;
  kind: Tab;
  pending: boolean;
  busy: boolean;
  onSelect: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isRep = member.role === "representative";
  const isSelf = member.id === selfId;
  const remove = kind === "remove";
  const canAct = remove ? !isSelf : !isRep;

  return (
    <li className={pending ? (remove ? "bg-red-50" : "bg-brand-50") : ""}>
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-bold text-gray-900">{member.name}</span>
            {isSelf && <Badge tone="gray">あなた</Badge>}
            {isRep && <Badge tone="brand">代表</Badge>}
            {member.is_manager && <Badge tone="amber">マネージャー</Badge>}
            {member.is_observer && <Badge tone="gray">閲覧専用</Badge>}
          </div>
          <p className="mt-0.5 text-xs text-gray-500">{member.grade}年</p>
        </div>
        {canAct && !pending && (
          <button
            type="button"
            onClick={onSelect}
            disabled={busy}
            className={`shrink-0 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50 ${
              remove ? "border-red-300 text-red-600 hover:bg-red-50" : "border-brand-300 text-brand-700 hover:bg-brand-50"
            }`}
          >
            {remove ? "削除" : "代表にする"}
          </button>
        )}
      </div>
      {pending && (
        <div className="px-4 pb-3">
          <p className={`text-xs font-medium ${remove ? "text-red-700" : "text-brand-700"}`}>
            {remove
              ? `${member.name} さんを削除しますか？投票・抽選・名簿の対象から外れます。参加した月の参加表と結果には名前が残り、本人が同じ方法で再登録すると同じアカウントに戻りますが、管理者の承認が済むまで投票できません。`
              : `${member.name} さんに代表権限を付与しますか？付与すると、日程・抽選・結果・メンバー管理をすべて操作できます。`}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="rounded-lg border border-gray-300 bg-white py-2 text-sm font-bold text-gray-600 disabled:opacity-50"
            >
              やめる
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className={`rounded-lg py-2 text-sm font-bold text-white disabled:opacity-50 ${remove ? "bg-red-600" : "bg-brand-600"}`}
            >
              {busy ? "処理中..." : remove ? "削除する" : "代表にする"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function MemberList({
  members, emptyText, selfId, kind, pending, busy, onSelect, onCancel, onConfirm,
}: {
  members: UserProfile[];
  emptyText: string;
  selfId: string;
  kind: Tab;
  pending: Action | null;
  busy: boolean;
  onSelect: (u: UserProfile) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const groups = groupByGender(members);
  if (groups.length === 0) {
    return <p className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-gray-500">{emptyText}</p>;
  }
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.gender} aria-label={g.label}>
          <h3 className="mb-1.5 flex items-baseline gap-2 px-1 text-sm font-bold text-gray-700">
            {g.label}
            <span className="text-xs font-medium text-gray-400">{g.members.length}人</span>
          </h3>
          <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
            {g.members.map((m) => (
              <MemberRow
                key={m.id}
                member={m}
                selfId={selfId}
                kind={kind}
                pending={pending?.kind === kind && pending.user.id === m.id}
                busy={busy}
                onSelect={() => onSelect(m)}
                onCancel={onCancel}
                onConfirm={onConfirm}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function MembersContent({ self }: { self: UserProfile }) {
  const router = useRouter();
  const params = useSearchParams();
  const tab: Tab = params.get("tab") === "remove" ? "remove" : "representative";
  const { data, error, isLoading, mutate } = useApi<RosterPage>("/v1/users?per_page=200");

  const [query, setQuery] = useState("");
  const [grade, setGrade] = useState<number | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  useAdminGenderLock(busy);

  const switchTab = (next: Tab) => {
    if (busy) return;
    setPending(null);
    setMessage(null);
    setQuery("");
    router.replace(`/admin/members?tab=${next}`, { scroll: false });
  };

  const confirm = async () => {
    if (!pending) return;
    const { kind, user } = pending;
    setBusy(true);
    setMessage(null);
    try {
      if (kind === "representative") {
        await apiClient.put(`/v1/users/${user.id}/role`, { role: "representative" });
        setMessage({ ok: true, text: `${user.name} さんに代表権限を付与しました` });
      } else {
        await apiClient.delete(`/v1/users/${user.id}`);
        setMessage({ ok: true, text: `${user.name} さんを削除しました` });
      }
      setPending(null);
      await mutate();
    } catch (err) {
      setMessage({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const users = data?.items ?? [];
  const listProps = {
    selfId: self.id,
    pending,
    busy,
    onSelect: (u: UserProfile) => { setMessage(null); setPending({ kind: tab, user: u }); },
    onCancel: () => setPending(null),
    onConfirm: confirm,
  };

  return (
    <main className="space-y-4 px-4 py-4">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1" role="tablist" aria-label="メンバー管理">
        {([
          { id: "representative", label: "代表権限の付与" },
          { id: "remove", label: "メンバーの削除" },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => switchTab(t.id)}
            disabled={busy}
            className={`rounded-lg py-2 text-sm font-bold ${tab === t.id ? "bg-white text-brand-700 shadow-sm" : "text-gray-500"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`rounded-lg border px-3 py-2 text-sm font-medium ${
            message.ok ? "border-green-200 bg-green-50 text-green-700" : "border-red-200 bg-red-50 text-red-600"
          }`}
        >
          {message.text}
        </p>
      )}

      {isLoading ? (
        <Loading />
      ) : error ? (
        <ErrorMessage message="名簿の取得に失敗しました" onRetry={() => mutate()} />
      ) : tab === "representative" ? (
        <>
          <p className="text-xs leading-relaxed text-gray-500">
            代表権限を付与できるのは{REPRESENTATIVE_GRADE}年生だけです。付与された人は男女どちらの管理もできます。
          </p>
          <SearchBox value={query} onChange={setQuery} />
          <MemberList
            {...listProps}
            kind="representative"
            members={representativeCandidates(users, query)}
            emptyText={query ? "該当する2年生がいません" : "2年生のメンバーがいません"}
          />
        </>
      ) : (
        <>
          <div>
            <span className="mb-1.5 block text-xs font-bold text-gray-600">学年</span>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="学年">
              {[1, 2, 3].map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={grade === g}
                  onClick={() => { setGrade(grade === g ? null : g); setPending(null); }}
                  disabled={busy}
                  className={`rounded-lg border py-2.5 text-sm font-bold ${
                    grade === g ? "border-brand-600 bg-brand-50 text-brand-700" : "border-gray-300 text-gray-500"
                  }`}
                >
                  {g}年
                </button>
              ))}
            </div>
          </div>
          <SearchBox value={query} onChange={setQuery} />
          <p className="text-xs leading-relaxed text-gray-500">
            卒業・退部したメンバーを、投票・抽選・名簿の対象から外します。参加した月の参加表と結果には名前が残ります。
          </p>
          <MemberList
            {...listProps}
            kind="remove"
            members={removalCandidates(users, self.id, grade, query)}
            emptyText={grade === null && !query ? "学年を選ぶか、名前で検索してください" : "該当するメンバーがいません"}
          />
        </>
      )}
    </main>
  );
}

export default function AdminMembersPage() {
  const { user, isLoading } = useRequireRepresentative();
  return (
    <>
      <AdminHeader title="メンバー管理" />
      {isLoading || !user ? (
        <Loading />
      ) : (
        <Suspense fallback={<Loading />}>
          <MembersContent self={user} />
        </Suspense>
      )}
    </>
  );
}
