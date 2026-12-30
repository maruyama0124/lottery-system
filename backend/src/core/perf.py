"""API ごとの負荷をメモリ上で集計する (利用状況の画面で見る)

1リクエストごとに、API の種類・状態コード・全体の時間・DB の時間と回数・CPU 時間と、誰の操作か (利用者の ID) を記録する。
IP やトークンは持たない。DB には保存しないため、再起動やデプロイで消える。
CPU 時間はプロセス全体の差分なので、同時に処理しているリクエストがあると少し混ざる。
"""
import os
import time
from collections import deque
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime, timezone
from statistics import median
from threading import Lock

from sqlalchemy import event
from sqlalchemy.engine import Engine

# API ごとに直近いくつまでを残すか。中央値と上位5%の計算に使う
KEEP_PER_ROUTE = 1000
# 誰がいつ何をしたかの記録を、新しい順にいくつまで残すか
KEEP_RECENT = 2000
SKIP_PATHS = {"/api/v1/health"}


@dataclass
class _Current:
    db_ms: float = 0.0
    db_count: int = 0


@dataclass
class _Sample:
    status: int
    total_ms: float
    db_ms: float
    db_count: int
    cpu_ms: float


@dataclass
class _Route:
    count: int = 0
    errors: int = 0  # 500 番台
    samples: deque = field(default_factory=lambda: deque(maxlen=KEEP_PER_ROUTE))


_current: ContextVar[_Current | None] = ContextVar("perf_current", default=None)
_routes: dict[str, _Route] = {}
_recent: deque = deque(maxlen=KEEP_RECENT)
_lock = Lock()
STARTED_AT = datetime.now(timezone.utc)


@event.listens_for(Engine, "before_cursor_execute")
def _before(conn, _cursor, _statement, _params, _context, _many):  # noqa: ANN001
    conn.info.setdefault("perf_t0", []).append(time.perf_counter())


@event.listens_for(Engine, "after_cursor_execute")
def _after(conn, _cursor, _statement, _params, _context, _many):  # noqa: ANN001
    t0 = conn.info["perf_t0"].pop()
    cur = _current.get()
    if cur is not None:
        cur.db_ms += (time.perf_counter() - t0) * 1000
        cur.db_count += 1


def start() -> tuple[_Current, object, float, float]:
    cur = _Current()
    return cur, _current.set(cur), time.perf_counter(), time.process_time()


def finish(token: tuple[_Current, object, float, float], method: str, route: str, status: int,
           user_id: str | None = None) -> None:
    cur, ctx_token, wall0, cpu0 = token
    _current.reset(ctx_token)
    sample = _Sample(status=status, total_ms=(time.perf_counter() - wall0) * 1000,
                     db_ms=cur.db_ms, db_count=cur.db_count, cpu_ms=(time.process_time() - cpu0) * 1000)
    key = f"{method} {route}"
    with _lock:
        r = _routes.setdefault(key, _Route())
        r.count += 1
        r.errors += status >= 500
        r.samples.append(sample)
        _recent.append({"at": datetime.now(timezone.utc), "user_id": user_id, "method": method, "route": route,
                        "status": status, "total_ms": round(sample.total_ms, 1), "db_ms": round(sample.db_ms, 1),
                        "db_count": sample.db_count, "cpu_ms": round(sample.cpu_ms, 1)})


def _p95(values: list[float]) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, int(len(s) * 0.95))]


def summary() -> list[dict]:
    with _lock:
        items = [(k, r.count, r.errors, list(r.samples)) for k, r in _routes.items()]
    out = []
    for key, count, errors, samples in items:
        method, route = key.split(" ", 1)
        total = [s.total_ms for s in samples]
        db = sum(s.db_ms for s in samples)
        out.append({
            "method": method, "route": route, "count": count, "errors": errors,
            "total_ms_median": round(median(total), 1), "total_ms_p95": round(_p95(total), 1),
            "db_ms_median": round(median(s.db_ms for s in samples), 1),
            "db_share": round(db / sum(total), 3) if sum(total) else 0,
            "db_count_median": median(s.db_count for s in samples),
            "cpu_ms_median": round(median(s.cpu_ms for s in samples), 1),
        })
    return sorted(out, key=lambda r: -r["count"])


def recent() -> list[dict]:
    """新しい順"""
    with _lock:
        return list(reversed(_recent))


def memory_mb() -> float | None:
    """今のメモリ使用量 (RSS)。Linux 以外では取れない"""
    try:
        with open("/proc/self/statm") as f:
            pages = int(f.read().split()[1])
        return round(pages * os.sysconf("SC_PAGE_SIZE") / 1024 / 1024, 1)
    except (OSError, ValueError):
        return None


def reset() -> None:
    """テスト用"""
    with _lock:
        _routes.clear()
        _recent.clear()
