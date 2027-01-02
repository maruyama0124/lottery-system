"""利用状況エンドポイント"""
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from src.api.deps import Representative
from src.db.session import get_db
from src.schemas.usage import ServerLoad, UsageMetrics, UsagePeople
from src.services.usage_service import UsageService

router = APIRouter(tags=["利用状況 (代表)"])

DbDep = Annotated[Session, Depends(get_db)]


@router.get("/usage-metrics", summary="利用状況の集計 (代表)", response_model=UsageMetrics)
def usage_metrics(_rep: Representative, db: DbDep) -> UsageMetrics:
    """代表のみ。男女とも集計する (代表の管理権限は男女共通: D-068)"""
    return UsageService(db).metrics()


@router.get("/usage-metrics/server", summary="操作ごとの負荷と操作の記録 (代表)", response_model=ServerLoad)
def server_load(
    rep: Representative, db: DbDep, days: Annotated[int, Query(ge=1, le=90)] = 7
) -> ServerLoad:
    """代表のみ。直近 days 日の操作ごとの負荷と操作の記録 (見ている代表自身の操作は除く)、Render の CPU・メモリ・リクエスト数 (直近7日)"""
    return UsageService(db).server_load(days=days, viewer_id=rep.id)


@router.get("/usage-metrics/people", summary="メンバーごとの利用状況 (代表)", response_model=UsagePeople)
def usage_people(_rep: Representative, db: DbDep) -> UsagePeople:
    """代表のみ。メンバーごとの利用状況、抽選の実行の記録、参加日が0回だった人"""
    return UsageService(db).people()
