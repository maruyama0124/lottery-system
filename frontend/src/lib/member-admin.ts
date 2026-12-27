// 管理画面のメンバー管理 (D-080) で使う一覧の絞り込み・並べ替え
import type { Gender, UserProfile } from "@/types/api";

/** 代表権限を付与できる学年。代表は2年生が務める (D-080) */
export const REPRESENTATIVE_GRADE = 2;

/** 名前検索用に空白（半角・全角）を除き、英字の大小を区別しない */
export function normalizeName(value: string): string {
  return value.replace(/[\s\u3000]+/g, "").toLowerCase();
}

export function matchesName(user: UserProfile, query: string): boolean {
  const q = normalizeName(query);
  return !q || normalizeName(user.name).includes(q);
}

export interface MemberGroup {
  gender: Gender;
  label: string;
  members: UserProfile[];
}

/** 男子・女子に分け、プレイヤー → マネージャー、名前順に並べる。空の性別は返さない */
export function groupByGender(users: UserProfile[]): MemberGroup[] {
  const sorted = [...users].sort((a, b) =>
    Number(a.is_manager) - Number(b.is_manager) || a.name.localeCompare(b.name, "ja"));
  return ([
    { gender: "male", label: "男子" },
    { gender: "female", label: "女子" },
  ] as const)
    .map((g) => ({ ...g, members: sorted.filter((u) => u.gender === g.gender) }))
    .filter((g) => g.members.length > 0);
}

/** 代表権限の付与候補: 2年生のみ。すでに代表の人も「代表」として表示する */
export function representativeCandidates(users: UserProfile[], query: string): UserProfile[] {
  return users.filter((u) => u.grade === REPRESENTATIVE_GRADE && matchesName(u, query));
}

/**
 * 削除の候補: 自分は含めない。学年を選んだらその学年だけにする。
 * 学年を選んでいない間は、名前を入力したときだけ全学年から探す。
 */
export function removalCandidates(
  users: UserProfile[], selfId: string, grade: number | null, query: string,
): UserProfile[] {
  if (grade === null && !normalizeName(query)) return [];
  return users.filter((u) => u.id !== selfId && (grade === null || u.grade === grade) && matchesName(u, query));
}
