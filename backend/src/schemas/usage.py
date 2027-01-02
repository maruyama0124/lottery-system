"""利用状況スキーマ。人数・件数だけで、個人を特定する値は含めない"""
from datetime import datetime

from pydantic import BaseModel


class MemberSummary(BaseModel):
    active: int
    active_male: int
    active_female: int
    managers: int
    observers: int
    pending: int
    pending_oldest_days: float | None
    withdrawn: int
    registered_30d: int


class GradeCount(BaseModel):
    gender: str
    grade: int
    n: int


class OpenModeCount(BaseModel):
    mode: str
    n: int


class BucketCount(BaseModel):
    bucket: str
    n: int


class PushSummary(BaseModel):
    members_with_push: int
    members: int


class PlatformCount(BaseModel):
    channel: str
    platform: str
    n: int


class DeliveryCount(BaseModel):
    kind: str
    status: str
    n: int


class MonthUsage(BaseModel):
    year_month: str
    gender: str
    status: str
    vote_starts_at: datetime
    vote_ends_at: datetime
    practices: int
    capacity: int | None
    voters: int
    votes: int
    eligible_now: int
    executions: int
    assigned: int
    manual: int
    zero_wins: int


class DaysCount(BaseModel):
    days: int
    n: int


class ViaCount(BaseModel):
    via: str
    n: int


class UsageMetrics(BaseModel):
    generated_at: datetime
    members: MemberSummary
    by_grade: list[GradeCount]
    open_mode: list[OpenModeCount]
    recency: list[BucketCount]
    push: PushSummary
    push_platform: list[PlatformCount]
    deliveries: list[DeliveryCount]
    months: list[MonthUsage]
    vote_timing: list[BucketCount]
    votes_per_voter: list[DaysCount]
    assigned_via: list[ViaCount]
    inactive_voters: int


class RouteLoad(BaseModel):
    method: str
    route: str
    count: int
    errors: int
    # 誰が呼んだか (役割は今の users.role)。auto は定期実行、anonymous はログイン前
    member_count: int
    representative_count: int
    auto_count: int
    anonymous_count: int
    total_ms_median: float
    total_ms_p95: float
    db_ms_median: float
    db_share: float
    db_count_median: float
    cpu_ms_median: float


class TimePoint(BaseModel):
    t: datetime
    v: float


class RequestPoint(BaseModel):
    t: datetime
    by_status: dict[str, int]


class RenderMetrics(BaseModel):
    days: int
    cpu: list[TimePoint]
    cpu_limit: float | None
    memory: list[TimePoint]
    memory_limit: float | None
    requests: list[RequestPoint]


class RecentRequest(BaseModel):
    at: datetime
    name: str | None  # ログイン前の操作や、退会して消えた人は None
    grade: int | None
    gender: str | None
    role: str | None  # member / representative。ログイン前の操作などは None
    method: str
    route: str
    # route の ID を、どの月・どの練習日・どの人かに置き換えたもの (例: /practice-months/{2027年1月 男子}/participation)
    path: str
    status: int
    total_ms: float
    db_ms: float
    db_count: int
    cpu_ms: float


class ServerLoad(BaseModel):
    """操作ごとの負荷と操作の記録は直近 days 日 (保存は90日まで)。Render の数字はキー未設定なら null"""
    days: int
    since: datetime | None  # 記録のいちばん古い日時。記録がなければ null
    memory_mb: float | None
    routes: list[RouteLoad]
    recent: list[RecentRequest]
    render: RenderMetrics | None
    render_error: str | None


class PersonUsage(BaseModel):
    name: str
    grade: int
    gender: str
    is_manager: bool
    is_observer: bool
    is_approved: bool
    role: str
    created_at: datetime
    last_opened_at: datetime | None
    last_open_mode: str | None
    has_push: bool
    latest_month: str | None
    latest_votes: int
    latest_assigned: int
    recent_months_voted: int
    recent_months: int


class ExecutionUsage(BaseModel):
    year_month: str
    gender: str
    executed_at: datetime
    executed_by: str
    is_active: bool
    assigned: int


class ZeroWin(BaseModel):
    year_month: str
    gender: str
    name: str
    grade: int
    votes_count: int


class UsagePeople(BaseModel):
    """誰が・どの学年が使っているか。名前・学年・性別までで、LINE / Apple の識別子や端末のトークンは含めない"""
    members: list[PersonUsage]
    executions: list[ExecutionUsage]
    zero_wins: list[ZeroWin]
