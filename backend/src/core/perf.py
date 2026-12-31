"""API ごとの負荷を測り、操作の記録 (api_request_logs) に保存する (利用状況の画面で見る)

1リクエストごとに、API の種類・状態コード・全体の時間・DB の時間と回数・CPU 時間と、誰の操作か (利用者の ID) を記録する。
IP やトークンは持たない。
保存はレスポンスを返した後、別のスレッドがまとめて行う (WRITE_INTERVAL 秒ごと)。利用者の待ち時間は増えない。
RETENTION_DAYS を過ぎた行は、保存のついでに1時間に1回消す。
CPU 時間はプロセス全体の差分なので、同時に処理しているリクエストがあると少し混ざる。
"""
import json
import logging
import os
import threading
import time
from collections import deque
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from src.core.ids import generate_id

logger = logging.getLogger(__name__)

SKIP_PATHS = {"/api/v1/health"}
RETENTION_DAYS = 90
WRITE_INTERVAL = 10
# DB に書けない間に溜める上限。超えたら古いものから捨てる
KEEP_PENDING = 5000
CLEANUP_INTERVAL = 3600


@dataclass
class _Current:
    db_ms: float = 0.0
    db_count: int = 0


_current: ContextVar[_Current | None] = ContextVar("perf_current", default=None)
_pending: deque = deque(maxlen=KEEP_PENDING)
_lock = threading.Lock()
_last_cleanup = 0.0
_stop = threading.Event()
_writer: threading.Thread | None = None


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


def start() -> tuple[_Current, object, float, float, datetime]:
    cur = _Current()
    return cur, _current.set(cur), time.perf_counter(), time.process_time(), datetime.now(timezone.utc)


def finish(token: tuple[_Current, object, float, float, datetime], method: str, route: str, status: int,
           user_id: str | None = None, path_params: dict[str, str] | None = None) -> None:
    cur, ctx_token, wall0, cpu0, at = token
    _current.reset(ctx_token)
    if user_id and user_id in excluded_users():
        return
    record = {
        "id": generate_id("arl"), "user_id": user_id, "method": method, "path": route, "at": at, "status": status,
        "total_ms": round((time.perf_counter() - wall0) * 1000, 1), "db_ms": round(cur.db_ms, 1),
        "db_count": cur.db_count, "cpu_ms": round((time.process_time() - cpu0) * 1000, 1),
        "path_params": json.dumps(path_params) if path_params else None,
    }
    with _lock:
        _pending.append(record)


_INSERT_OPERATION = text("""
INSERT INTO api_operations (id, method, path) VALUES (:id, :method, :path)
ON CONFLICT (method, path) DO NOTHING
""")

# 操作の ID は api_operations から引く。利用者がいなければ (テスト用の DB を空にした後など) null にする
_INSERT_LOG = text("""
INSERT INTO api_request_logs (id, user_id, operation_id, requested_at, status, total_ms, db_ms, db_count, cpu_ms, path_params)
SELECT :id, (SELECT u.id FROM users u WHERE u.id = :user_id), o.id, :at, :status, :total_ms, :db_ms, :db_count, :cpu_ms,
  CAST(:path_params AS jsonb)
FROM api_operations o WHERE o.method = :method AND o.path = :path
""")

_DELETE_OLD = text("DELETE FROM api_request_logs WHERE requested_at < now() - make_interval(days => :days)")


def excluded_users() -> set[str]:
    """設定 PERF_EXCLUDE_USER_IDS の利用者。操作は保存せず、利用状況のすべての数字から除く"""
    from src.core.config import get_settings

    return {u.strip() for u in get_settings().perf_exclude_user_ids.split(",") if u.strip()}


def flush(db: Session) -> int:
    """溜まった記録を db に書く。commit は呼び出し側が行う。書いた件数を返す"""
    global _last_cleanup
    with _lock:
        records = list(_pending)
        _pending.clear()
    if records:
        ops = {(r["method"], r["path"]) for r in records}
        db.execute(_INSERT_OPERATION, [{"id": generate_id("aop"), "method": m, "path": p} for m, p in sorted(ops)])
        db.execute(_INSERT_LOG, records)
    if time.monotonic() - _last_cleanup > CLEANUP_INTERVAL:
        db.execute(_DELETE_OLD, {"days": RETENTION_DAYS})
        _last_cleanup = time.monotonic()
    return len(records)


def _write_loop(session_factory) -> None:  # noqa: ANN001
    while not _stop.wait(WRITE_INTERVAL):
        _write_once(session_factory)
    _write_once(session_factory)


def _write_once(session_factory) -> None:  # noqa: ANN001
    try:
        with session_factory() as db:
            flush(db)
            db.commit()
    except Exception as e:  # noqa: BLE001  記録が書けなくてもアプリは止めない
        logger.warning("api request logs not saved: %s", type(e).__name__)


def start_writer(session_factory) -> None:  # noqa: ANN001
    """アプリの起動時に呼ぶ。テストでは呼ばず、flush を直接使う"""
    global _writer
    if _writer is not None and _writer.is_alive():
        return
    _stop.clear()
    _writer = threading.Thread(target=_write_loop, args=(session_factory,), name="perf-writer", daemon=True)
    _writer.start()


def stop_writer() -> None:
    """アプリの終了時に呼ぶ。残っている記録を書いてから止める"""
    _stop.set()
    if _writer is not None:
        _writer.join(timeout=WRITE_INTERVAL)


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
    global _last_cleanup
    with _lock:
        _pending.clear()
    _last_cleanup = 0.0
