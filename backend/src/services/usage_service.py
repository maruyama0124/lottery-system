"""利用状況の集計。代表が管理画面で使われ方と改善点、サーバーの負荷を確かめるためのもの"""
import logging

import httpx
from sqlalchemy.orm import Session

from src.core import perf, render_metrics
from src.repositories.usage_repository import UsageRepository
from src.schemas.usage import RecentRequest, ServerLoad, UsageMetrics, UsagePeople

logger = logging.getLogger(__name__)


class UsageService:
    def __init__(self, db: Session) -> None:
        self.repo = UsageRepository(db)

    def metrics(self) -> UsageMetrics:
        return UsageMetrics.model_validate(self.repo.metrics(sorted(perf.excluded_users())))

    def people(self) -> UsagePeople:
        return UsagePeople.model_validate(self.repo.people(sorted(perf.excluded_users())))

    def server_load(self, days: int = 7, viewer_id: str | None = None) -> ServerLoad:
        """直近 days 日の操作の記録。viewer_id (画面を見ている代表) 自身の操作は除く"""
        render, error = None, None
        try:
            render = render_metrics.fetch()
        except httpx.HTTPError as e:
            # キーの誤りや回数の制限で読めなくても、操作の記録は返す
            logger.warning("render metrics unavailable: %s", type(e).__name__)
            error = "Render の数字を読めませんでした"
        # 書き込み待ちの記録も含めて見せる
        perf.flush(self.repo.db)
        excluded = perf.excluded_users()
        load = self.repo.server_load(days, viewer_id, sorted(excluded))
        recent = load["recent"]
        params = [r.pop("path_params") or {} for r in recent]
        found = self.repo.targets(
            sorted({p["pm_id"] for p in params if "pm_id" in p}),
            sorted({p["practice_id"] for p in params if "practice_id" in p}),
            sorted({p["user_id"] for p in params if "user_id" in p} - excluded),
        )
        rows = [RecentRequest(**r, path=display_path(r["route"], p, found)) for r, p in zip(recent, params)]
        return ServerLoad(days=days, since=load["since"], memory_mb=perf.memory_mb(), routes=load["routes"],
                          recent=rows, render=render, render_error=error)


GENDER_LABEL = {"male": "男子", "female": "女子"}


def display_path(route: str, params: dict[str, str], found: dict[str, dict]) -> str:
    """パスの ID を、どの月・どの練習日・どの人かに置き換える。消えた行は「不明な月」などとし、ID を記録する前の行は「月」などの種類だけを出す"""
    def month(pm_id: str) -> str:
        if pm_id not in found["months"]:
            return "不明な月"
        year_month, gender = found["months"][pm_id]
        y, m = year_month.split("-")
        return f"{y}年{int(m)}月 {GENDER_LABEL.get(gender, gender)}"

    def practice(practice_id: str) -> str:
        d = found["practices"].get(practice_id)
        return f"{d.month}月{d.day}日の練習" if d else "不明な練習日"

    resolve = {"pm_id": month, "practice_id": practice, "user_id": lambda u: found["users"].get(u, "不明なメンバー")}
    # ID を記録する前の行は、何の ID かだけを出す
    kind = {"pm_id": "月", "practice_id": "練習日", "user_id": "メンバー"}
    path = route
    for key, to_label in resolve.items():
        if f"{{{key}}}" in path:
            path = path.replace(f"{{{key}}}", "{" + (to_label(params[key]) if key in params else kind[key]) + "}")
    return path
