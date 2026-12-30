"""Render の API からサーバーの CPU・メモリ・リクエスト数を読む (利用状況の画面で見る)

キーは Monitoring の Read だけを許可したものを使う。Render の API には回数の制限があるため、5分間は前回の結果を使い回す。
"""
import time
from datetime import datetime, timedelta, timezone
from threading import Lock

import httpx

from src.core.config import get_settings

API = "https://api.render.com/v1/metrics"
CACHE_SECONDS = 300
DAYS = 7

_cache: dict = {"at": 0.0, "data": None}
_lock = Lock()


def _series(rows: list[dict]) -> list[dict]:
    """インスタンスごとの系列を時刻ごとにまとめる。デプロイの入れ替わりで重なる時刻は大きい方を取る"""
    by_t: dict[str, float] = {}
    for row in rows:
        for v in row.get("values", []):
            by_t[v["timestamp"]] = max(by_t.get(v["timestamp"], 0.0), float(v["value"]))
    return [{"t": t, "v": by_t[t]} for t in sorted(by_t)]


def _latest(rows: list[dict]) -> float | None:
    s = _series(rows)
    return s[-1]["v"] if s else None


def fetch() -> dict | None:
    s = get_settings()
    if not (s.render_api_key and s.render_service_id):
        return None
    with _lock:
        if _cache["data"] is not None and time.monotonic() - _cache["at"] < CACHE_SECONDS:
            return _cache["data"]
        end = datetime.now(timezone.utc).replace(microsecond=0)
        params = {"resource": s.render_service_id, "resolutionSeconds": 3600,
                  "startTime": (end - timedelta(days=DAYS)).isoformat().replace("+00:00", "Z"),
                  "endTime": end.isoformat().replace("+00:00", "Z")}
        got: dict[str, list] = {}
        with httpx.Client(timeout=10, headers={"Authorization": f"Bearer {s.render_api_key}",
                                               "Accept": "application/json"}) as client:
            for name in ("cpu", "cpu-limit", "memory", "memory-limit", "http-requests"):
                res = client.get(f"{API}/{name}", params=params)
                res.raise_for_status()
                got[name] = res.json()
        requests: dict[str, dict[str, int]] = {}
        for row in got["http-requests"]:
            code = next((l["value"] for l in row.get("labels", []) if l["field"] == "statusCode"), "other")
            for v in row.get("values", []):
                requests.setdefault(v["timestamp"], {})
                requests[v["timestamp"]][code] = requests[v["timestamp"]].get(code, 0) + int(v["value"])
        data = {
            "days": DAYS,
            "cpu": _series(got["cpu"]),
            "cpu_limit": _latest(got["cpu-limit"]),
            "memory": _series(got["memory"]),
            "memory_limit": _latest(got["memory-limit"]),
            "requests": [{"t": t, "by_status": requests[t]} for t in sorted(requests)],
        }
        _cache.update(at=time.monotonic(), data=data)
        return data
