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
        return UsageMetrics.model_validate(self.repo.metrics())

    def people(self) -> UsagePeople:
        return UsagePeople.model_validate(self.repo.people())

    def server_load(self) -> ServerLoad:
        render, error = None, None
        try:
            render = render_metrics.fetch()
        except httpx.HTTPError as e:
            # キーの誤りや回数の制限で読めなくても、API ごとの負荷は返す
            logger.warning("render metrics unavailable: %s", type(e).__name__)
            error = "Render の数字を読めませんでした"
        recent = perf.recent()
        names = self.repo.names(sorted({r["user_id"] for r in recent if r["user_id"]}))
        rows = []
        for r in recent:
            who = names.get(r["user_id"] or "", {})
            rows.append(RecentRequest(**{k: v for k, v in r.items() if k != "user_id"},
                                      name=who.get("name"), grade=who.get("grade"), gender=who.get("gender")))
        return ServerLoad(since=perf.STARTED_AT, memory_mb=perf.memory_mb(), routes=perf.summary(),
                          recent=rows, render=render, render_error=error)
