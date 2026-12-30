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
        load = self.repo.server_load(days, viewer_id)
        return ServerLoad(days=days, since=load["since"], memory_mb=perf.memory_mb(), routes=load["routes"],
                          recent=[RecentRequest(**r) for r in load["recent"]], render=render, render_error=error)
