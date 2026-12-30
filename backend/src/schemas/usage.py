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


class ServerLoad(BaseModel):
    """API ごとの負荷はこのプロセスが起動してからの集計。Render の数字はキー未設定なら null"""
    since: datetime
    memory_mb: float | None
    routes: list[RouteLoad]
    render: RenderMetrics | None
    render_error: str | None
