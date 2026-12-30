"""利用状況の集計。代表が管理画面で使われ方と改善点、サーバーの負荷を確かめるためのもの"""
import logging

import httpx
from sqlalchemy.orm import Session

from src.core import perf, render_metrics
from src.repositories.usage_repository import UsageRepository
from src.schemas.usage import ServerLoad, UsageMetrics

logger = logging.getLogger(__name__)


class UsageService:
    def __init__(self, db: Session) -> None:
        self.repo = UsageRepository(db)

    def metrics(self) -> UsageMetrics:
        return UsageMetrics.model_validate(self.repo.metrics())

    @staticmethod
    def server_load() -> ServerLoad:
        render, error = None, None
        try:
            render = render_metrics.fetch()
        except httpx.HTTPError as e:
            # キーの誤りや回数の制限で読めなくても、API ごとの負荷は返す
            logger.warning("render metrics unavailable: %s", type(e).__name__)
            error = "Render の数字を読めませんでした"
        return ServerLoad(since=perf.STARTED_AT, memory_mb=perf.memory_mb(), routes=perf.summary(),
                          render=render, render_error=error)
