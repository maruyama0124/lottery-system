"""結果エンドポイント — 結果取得・微調整の一括保存・公開。"""
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Response, status
from sqlalchemy.orm import Session

from src.api.deps import ApprovedUser, Representative
from src.db.session import get_db
from src.schemas.results import AssignmentBatchRequest, FullResults, MyResults, ParticipationTable
from src.services.result_query_service import ResultQueryService
from src.services.result_command_service import ResultCommandService
from src.services.notification_service import deliver_in_background

router = APIRouter(tags=["結果と公開"])

DbDep = Annotated[Session, Depends(get_db)]


@router.get("/practice-months/{pm_id}/results/me", summary="自分の結果", response_model=MyResults)
def my_results(pm_id: str, user: ApprovedUser, db: DbDep) -> MyResults:
    return ResultQueryService(db).my_results(user, pm_id)


@router.get("/practice-months/{pm_id}/participation", summary="練習参加表", response_model=ParticipationTable)
def participation_table(pm_id: str, user: ApprovedUser, db: DbDep) -> ParticipationTable:
    """練習参加表。メンバーも閲覧できる。公開前は 404 (REQ-006.5 / D-025)"""
    return ResultQueryService(db).participation_table(user, pm_id)


@router.get("/practice-months/{pm_id}/results", summary="全員の結果 (代表・公開前も含む)", response_model=FullResults)
def full_results(pm_id: str, rep: Representative, db: DbDep) -> FullResults:
    return ResultQueryService(db).full_results(rep, pm_id)


@router.put("/practice-months/{pm_id}/assignments", summary="結果の微調整の保存 (代表)", status_code=status.HTTP_204_NO_CONTENT)
def save_assignments(pm_id: str, data: AssignmentBatchRequest, rep: Representative, db: DbDep) -> Response:
    ResultCommandService(db).save_assignments(rep, pm_id, data)
    # yield依存関数の終了は応答後になり得る。保存成功を返す前にcommitを確定する。
    # 例外時のrollbackはget_dbが担い、成功後のget_db.commitは空の処理になる。
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/practice-months/{pm_id}/publish", summary="結果の公開 (代表)", status_code=status.HTTP_204_NO_CONTENT)
def publish_results(pm_id: str, rep: Representative, db: DbDep, background: BackgroundTasks) -> Response:
    notification_id = ResultCommandService(db).publish(rep, pm_id)
    # 公開を確定してから、応答の後で通知を送る (D-086)。送信の遅れで公開の応答を待たせない
    db.commit()
    if notification_id:
        background.add_task(deliver_in_background, db, notification_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
