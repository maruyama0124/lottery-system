// OpenAPI (specification/docs/api-design/openapi.yaml) の components/schemas に対応する型定義
// このファイルは共通基盤。画面実装で変更しないこと (READ ONLY)

export type Gender = "male" | "female";
export type Role = "member" | "representative";
export type PracticeMonthStatus = "draft" | "voting" | "closed" | "drawn" | "published";
export type AssignedVia =
  | "manager"
  | "grade3"
  | "guaranteed"
  | "distribution"
  | "overflow"
  | "manual";

export interface ApiError {
  code: string;
  message: string;
  details?: { field: string; reason: string }[];
}

// ---------- 認証 ----------

export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
  address: string;
  phone_number: string;
  grade: number;
  gender: Gender;
  faculty_department: string;
  student_number: string;
  is_manager: boolean;
}

/** メールアドレス確認 (REQ-001.5) */
export interface VerifyEmailRequest {
  email: string;
  /** 6桁の数字 */
  code: string;
}

/** 確認コードの再送 (REQ-001.6) */
export interface ResendVerificationRequest {
  email: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  phone_number: string;
  grade: number;
  gender: Gender;
  faculty_department: string;
  student_number: string;
  is_manager: boolean;
  /** 閲覧専用 (D-039)。投票・抽選・名簿の対象外 */
  is_observer: boolean;
  /** 管理者の承認 (D-077)。false の間は投票できない */
  is_approved: boolean;
  /** 登録に使ったログイン方法 (D-082)。LINE・Apple のユーザーIDは返らない */
  login_method?: "line" | "apple" | null;
  role: Role;
  created_at: string;
  updated_at: string;
}

export interface UserUpdateRequest {
  name?: string;
  address?: string;
  phone_number?: string;
  grade?: number;
  faculty_department?: string;
  student_number?: string;
  is_manager?: boolean;
}

export interface RosterPage {
  items: UserProfile[];
  total: number;
  page: number;
  per_page: number;
}

// ---------- 月別練習・練習日 ----------

export interface Practice {
  id: string;
  practice_date: string; // YYYY-MM-DD
  starts_at: string; // HH:MM
  ends_at: string;
  location: string;
  capacity: number | null;
  /** 参加できる学年 (D-037)。null は全学年 */
  allowed_grades: number[] | null;
  /** 備考 (D-041)。「練習試合の予定」など */
  note: string | null;
  vote_count: number;
}

export interface PracticeMonth {
  id: string;
  year_month: string; // YYYY-MM
  gender: Gender;
  vote_starts_at: string;
  vote_ends_at: string;
  status: PracticeMonthStatus;
  published_at: string | null;
}

export interface PracticeCreated extends Practice {
  practice_month_id: string;
}

export interface PracticeGenderEdit {
  practice: Practice;
  genders: Gender[];
  available_genders: Gender[];
  versions: Partial<Record<Gender, { id: string; updated_at: string }>>;
}

export interface PracticeMonthDetail extends PracticeMonth {
  practices: Practice[];
}

export interface PracticeCreateRequest {
  practice_date: string;
  starts_at: string;
  ends_at: string;
  location: string;
  /** 参加できる学年。null は全学年 */
  allowed_grades: number[] | null;
  /** 備考。null は記載なし */
  note: string | null;
}

export interface PracticeMonthCreateRequest {
  year_month: string;
  vote_starts_at: string;
  vote_ends_at: string;
  practices: PracticeCreateRequest[];
}

/** よく使う練習の組み合わせ（過去の登録実績から: D-014） */
export interface PracticeSuggestion {
  location: string;
  /** HH:MM */
  starts_at: string;
  /** HH:MM */
  ends_at: string;
  capacity: number | null;
  use_count: number;
}

// ---------- 投票 ----------

export interface VoteStatus {
  practice_month_id: string;
  voted_practice_ids: string[];
  /** 既存投票を維持し、変更できない確定日。設定操作は管理者のDB操作のみ。 */
  locked_practice_ids: string[];
  editable: boolean;
}

// ---------- 抽選・結果 ----------

/** 抽選前の調整画面: ある練習日の、ある学年の投票状況と枠 (D-015) */
export interface GradeVoteSummary {
  grade: number;
  /** その日に投票した人数 */
  voters: number;
  /** 代表が設定済みの参加人数枠。未設定なら null */
  quota: number | null;
  /** 投票数の比率で按分した提案値 */
  suggested_quota: number;
}

export interface PracticeVoteSummary {
  practice_id: string;
  practice_date: string;
  starts_at: string;
  ends_at: string;
  location: string;
  capacity: number | null;
  /** 参加できる学年 (D-037)。null は全学年 */
  allowed_grades: number[] | null;
  /** 3年 → 1年の順 */
  grades: GradeVoteSummary[];
}

export interface VoteSummary {
  practice_month_id: string;
  /** 全練習日の全学年に枠が設定済みか（抽選できるか） */
  quotas_ready: boolean;
  practices: PracticeVoteSummary[];
}

export interface LotteryExecution {
  id: string;
  practice_month_id: string;
  executed_by: string;
  random_seed: number;
  is_active: boolean;
  warnings: string[];
  created_at: string;
}

export interface MyResults {
  practice_month_id: string;
  assignments: { practice: Practice }[];
}

/** 練習参加表 (D-025) — 縦にメンバー・横に練習日 */
export interface ParticipationRow {
  user_id: string;
  name: string;
  is_manager: boolean;
  has_voted: boolean; // 未投票者も行に並ぶ (D-043)
  practice_ids: string[]; // 参加する練習日。参加しない人は空
}

export interface ParticipationGradeSection {
  grade: number;
  rows: ParticipationRow[];
}

export interface ParticipationTable {
  practice_month_id: string;
  year_month: string;
  practices: Practice[];
  grades: ParticipationGradeSection[];
}

export interface Participant {
  assignment_id: string;
  user_id: string;
  name: string;
  grade: number;
  is_manager: boolean;
  assigned_via: AssignedVia;
  /** 公開後の微調整は再公開までメンバーに見えない (D-044)。
   *  pending = 追加予定 / published = 公開済み / removing = 削除予定 */
  publish_state: PublishState;
}

export type PublishState = "pending" | "published" | "removing";

export interface PracticeResults {
  practice: Practice;
  participants: Participant[];
}

export interface MemberResult {
  user_id: string;
  name: string;
  grade: number;
  is_manager: boolean;
  votes_count: number;
  wins_count: number;
  /** 前月の当選/投票。前月の公開実績が無ければ 0 */
  prev_wins_count: number;
  prev_votes_count: number;
  practice_ids: string[];
  /** 投票した練習日。微調整で「この人はこの日に来られるのか」を判断するために使う */
  voted_practice_ids: string[];
}

export interface FullResults {
  by_practice: PracticeResults[];
  by_member: MemberResult[];
}

export interface AssignmentChange {
  practice_id: string;
  user_id: string;
  participating: boolean;
  expected_assignment_id: string | null;
  expected_publish_state: PublishState | null;
}

export interface AssignmentBatchRequest {
  changes: AssignmentChange[];
  expected_month_status: PracticeMonthStatus;
  expected_published_at: string | null;
}

// 利用状況。人数・件数だけで、個人を特定する値は含まない
export interface UsageMonth {
  year_month: string;
  gender: Gender;
  status: PracticeMonthStatus;
  vote_starts_at: string;
  vote_ends_at: string;
  practices: number;
  capacity: number | null;
  voters: number;
  votes: number;
  eligible_now: number;
  executions: number;
  assigned: number;
  manual: number;
  zero_wins: number;
}

export interface UsageMetrics {
  generated_at: string;
  members: {
    active: number; active_male: number; active_female: number; managers: number; observers: number;
    pending: number; pending_oldest_days: number | null; withdrawn: number; registered_30d: number;
  };
  by_grade: { gender: Gender; grade: number; n: number }[];
  open_mode: { mode: string; n: number }[];
  recency: { bucket: string; n: number }[];
  push: { members_with_push: number; members: number };
  push_platform: { channel: string; platform: string; n: number }[];
  deliveries: { kind: string; status: string; n: number }[];
  months: UsageMonth[];
  vote_timing: { bucket: string; n: number }[];
  votes_per_voter: { days: number; n: number }[];
  assigned_via: { via: string; n: number }[];
  inactive_voters: number;
}

// サーバーの負荷。API ごとの値はバックエンドが起動してからの集計
export interface RouteLoad {
  method: string; route: string; count: number; errors: number;
  member_count: number; representative_count: number; auto_count: number; anonymous_count: number;
  total_ms_median: number; total_ms_p95: number; db_ms_median: number; db_share: number;
  db_count_median: number; cpu_ms_median: number;
}

export interface RecentRequest {
  at: string; name: string | null; grade: number | null; gender: Gender | null; role: "member" | "representative" | null;
  method: string; route: string; path: string; status: number; total_ms: number; db_ms: number; db_count: number; cpu_ms: number;
}

export interface ServerLoad {
  days: number;
  since: string | null;
  memory_mb: number | null;
  routes: RouteLoad[];
  recent: RecentRequest[];
  render: {
    days: number;
    cpu: { t: string; v: number }[];
    cpu_limit: number | null;
    memory: { t: string; v: number }[];
    memory_limit: number | null;
    requests: { t: string; by_status: Record<string, number> }[];
  } | null;
  render_error: string | null;
}

// 誰が・どの学年が使っているか (代表だけが見る)
export interface PersonUsage {
  name: string; grade: number; gender: Gender; is_manager: boolean; is_observer: boolean; is_approved: boolean;
  role: string; created_at: string; last_opened_at: string | null; last_open_mode: string | null; has_push: boolean;
  latest_month: string | null; latest_votes: number; latest_assigned: number;
  recent_months_voted: number; recent_months: number;
}

export interface UsagePeople {
  members: PersonUsage[];
  executions: { year_month: string; gender: Gender; executed_at: string; executed_by: string; is_active: boolean; assigned: number }[];
  zero_wins: { year_month: string; gender: Gender; name: string; grade: number; votes_count: number }[];
}
