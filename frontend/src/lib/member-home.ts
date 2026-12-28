import type { Gender, MyResults, ParticipationTable, PracticeMonth, PracticeMonthDetail, UserProfile, VoteStatus } from "@/types/api";

/** メンバー向け公開APIだけを束ねる。管理用 /results は含めない。 */
export interface MemberHome {
  user: UserProfile;
  months: PracticeMonth[];
  detail: PracticeMonthDetail | null;
  voteStatus: VoteStatus | null;
  myResults: MyResults | null;
  participation: ParticipationTable | null;
}

export function userScope(user: UserProfile): string {
  return [user.id, user.gender, user.role, user.grade, user.is_manager, user.is_observer, user.is_approved].join(":");
}

/** 投票できる本人か。閲覧専用 (D-039) は日程の閲覧のみ。承認待ち (D-077) は日程も見られない (D-089)。 */
export function canVote(user: UserProfile): boolean {
  return !user.is_observer && user.is_approved;
}

/** 練習の日程・場所と参加表を見られるか。承認待ち (D-089) は見られない。閲覧専用は見られる。 */
export function canSeeSchedule(user: UserProfile): boolean {
  return user.is_approved || user.is_observer;
}

export async function loadMemberHome(
  get: <T>(path: string) => Promise<T>, gender: Gender, monthId: string | null,
): Promise<MemberHome> {
  // 認証済みの本人情報と月一覧は並行取得。クライアントの権限情報は信用しない。
  // 承認待ちの人には月一覧も 403 で返る (D-089)。日程・参加表は取得しない
  const [user, months] = await Promise.all([
    get<UserProfile>("/v1/users/me"),
    get<PracticeMonth[]>(`/v1/practice-months?gender=${gender}`)
      .catch((error: unknown) => {
        if (error instanceof Response && error.status === 403) return null;
        throw error;
      }),
  ]);
  if (!canSeeSchedule(user) || !months) {
    return { user, months: [], detail: null, voteStatus: null, myResults: null, participation: null };
  }
  const month = monthId ? months.find((m) => m.id === monthId) : months[0];
  if (!month) return { user, months, detail: null, voteStatus: null, myResults: null, participation: null };
  const base = `/v1/practice-months/${month.id}`;
  const own = user.gender === gender && canVote(user);
  const published = month.status === "published";
  const inVoteWindow = (m: PracticeMonth) => Date.now() >= Date.parse(m.vote_starts_at)
    && Date.now() <= Date.parse(m.vote_ends_at);
  // 公開済みでも受付中なら、確定日と未確定日の投票可否をサーバーへ確認する。
  // 通常の締切済み公開月には通信を増やさない。
  const requestVotes = own && (!published || inVoteWindow(month));
  const [detail, voteStatus, myResults, participation] = await Promise.all([
    get<PracticeMonthDetail>(base),
    requestVotes ? get<VoteStatus>(`${base}/votes/me`) : null,
    own && published ? get<MyResults>(`${base}/results/me`) : null,
    published ? get<ParticipationTable>(`${base}/participation`) : null,
  ]);
  const becamePublished = !published && detail.status === "published";
  const [latestMine, latestTable] = becamePublished ? await Promise.all([
    own ? get<MyResults>(`${base}/results/me`) : null,
    get<ParticipationTable>(`${base}/participation`),
  ]) : [myResults, participation];
  // 月一覧取得後に受付期間が変更された場合も投票フォームを取りこぼさない。
  const latestVotes = own && !requestVotes && (detail.status !== "published" || inVoteWindow(detail))
    ? await get<VoteStatus>(`${base}/votes/me`) : voteStatus;
  // 取得途中に非公開へ変わった場合も、結果を混ぜない。
  return {
    user, months: months.map((m) => m.id === detail.id ? detail : m), detail,
    voteStatus: latestVotes,
    myResults: detail.status === "published" ? latestMine : null,
    participation: detail.status === "published" ? latestTable : null,
  };
}
