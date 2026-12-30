"""利用状況エンドポイント"""
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from src.api.deps import Representative
from src.db.session import get_db
from src.schemas.usage import ServerLoad, UsageMetrics, UsagePeople
from src.services.usage_service import UsageService

router = APIRouter(tags=["usage"])

DbDep = Annotated[Session, Depends(get_db)]


@router.get("/usage-metrics", response_model=UsageMetrics)
def usage_metrics(_rep: Representative, db: DbDep) -> UsageMetrics:
    """代表のみ。男女とも集計する (代表の管理権限は男女共通: D-068)"""
    return UsageService(db).metrics()


@router.get("/usage-metrics/server", response_model=ServerLoad)
def server_load(_rep: Representative, db: DbDep) -> ServerLoad:
    """代表のみ。API ごとの負荷 (起動してから) と、Render の CPU・メモリ・リクエスト数 (直近7日)"""
    return UsageService(db).server_load()


@router.get("/usage-metrics/people", response_model=UsagePeople)
def usage_people(_rep: Representative, db: DbDep) -> UsagePeople:
    """代表のみ。メンバーごとの利用状況、抽選の実行の記録、参加日が0回だった人"""
    return UsageService(db).people()
