"""利用状況の集計。代表が管理画面で使われ方と改善点を確かめるためのもの"""
from sqlalchemy.orm import Session

from src.repositories.usage_repository import UsageRepository
from src.schemas.usage import UsageMetrics


class UsageService:
    def __init__(self, db: Session) -> None:
        self.repo = UsageRepository(db)

    def metrics(self) -> UsageMetrics:
        return UsageMetrics.model_validate(self.repo.metrics())
