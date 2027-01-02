"""日程エンドポイント — 月別練習・練習日の登録・取得・更新・削除。"""
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from src.api.deps import ApprovedUser, Representative
from src.db.models import PracticeMonth
from src.db.session import get_db
from src.repositories.practice_repository import PracticeRepository
from src.schemas.practices import (
    PracticeMonthBatchCreateRequest,
    PracticeBatchCreateRequest,
    PracticeCreatedResponse,
    PracticeGenderEditResponse,
    PracticeGenderUpdateRequest,
    PracticeMonthDetailResponse,
    PracticeMonthResponse,
    PracticeMonthUpdateRequest,
    PracticeResponse,
    PracticeSuggestion,
)
from src.services.practice_service import PracticeService

router = APIRouter(tags=["日程 (月と練習日)"])

DbDep = Annotated[Session, Depends(get_db)]


def _detail(db: Session, pm: PracticeMonth) -> PracticeMonthDetailResponse:
    repo = PracticeRepository(db)
    counts: dict[str, int] = repo.vote_counts(pm.id)
    practices: list[PracticeResponse] = [
        PracticeResponse.model_validate(p).model_copy(update={"vote_count": counts.get(p.id, 0)})
        for p in repo.list_by_month(pm.id)
    ]
    return PracticeMonthDetailResponse.model_validate(pm).model_copy(
        update={"practices": practices}
    )


# ---------- 月別練習 ----------


@router.post("/practice-months/batch", summary="月の作成 (代表・男女まとめて)", status_code=status.HTTP_201_CREATED,
             response_model=list[PracticeMonthDetailResponse])
def create_practice_months(data: PracticeMonthBatchCreateRequest, rep: Representative, db: DbDep) -> list[PracticeMonthDetailResponse]:
    try:
        months = PracticeService(db).create_months(rep, data)
        result = [_detail(db, pm) for pm in months]
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.get("/practice-months", summary="月の一覧", response_model=list[PracticeMonthResponse])
def list_practice_months(
    user: ApprovedUser,
    db: DbDep,
    year_month: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}$")] = None,
    gender: Annotated[str | None, Query(pattern=r"^(male|female)$")] = None,
) -> list[PracticeMonthResponse]:
    """既定は自分の性別。gender 指定で他方の予定も閲覧できる (D-038)"""
    months = PracticeService(db).list_months(user, year_month, gender)
    return [PracticeMonthResponse.model_validate(pm) for pm in months]


@router.get("/practice-months/{pm_id}", summary="月の詳細 (練習日と投票数)", response_model=PracticeMonthDetailResponse)
def get_practice_month(pm_id: str, user: ApprovedUser, db: DbDep) -> PracticeMonthDetailResponse:
    pm = PracticeService(db).get_month_for(user, pm_id)
    return _detail(db, pm)


@router.put("/practice-months/{pm_id}", summary="受付期間の変更 (代表)", status_code=status.HTTP_204_NO_CONTENT)
def update_practice_month(
    pm_id: str, data: PracticeMonthUpdateRequest, rep: Representative, db: DbDep
) -> Response:
    PracticeService(db).update_month(rep, pm_id, data)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- 練習日 ----------


@router.post("/practices/batch", summary="練習日の追加 (代表・男女まとめて)", status_code=status.HTTP_201_CREATED,
             response_model=list[PracticeCreatedResponse])
def add_practices(data: PracticeBatchCreateRequest, rep: Representative, db: DbDep) -> list[PracticeCreatedResponse]:
    try:
        practices = PracticeService(db).add_practices(rep, data)
        result = [PracticeCreatedResponse.model_validate(p) for p in practices]
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise


@router.get("/practices/suggestions", summary="練習日の入力候補 (代表)", response_model=list[PracticeSuggestion])
def list_practice_suggestions(rep: Representative, db: DbDep,
    gender: Annotated[str | None, Query(pattern=r"^(male|female)$")] = None,
) -> list[PracticeSuggestion]:
    """よく使う練習の組み合わせ（選択性別の過去実績から）(D-068)"""
    rows = PracticeRepository(db).suggestions(gender or rep.gender)
    return [
        PracticeSuggestion(
            location=location,
            starts_at=starts_at,
            ends_at=ends_at,
            capacity=capacity,
            use_count=use_count,
        )
        for location, starts_at, ends_at, capacity, use_count in rows
    ]


@router.get("/practices/{practice_id}/genders", summary="練習日の編集内容の取得 (代表)", response_model=PracticeGenderEditResponse)
def get_practice_gender_edit(practice_id: str, rep: Representative, db: DbDep) -> PracticeGenderEditResponse:
    return PracticeService(db).get_practice_gender_edit(rep, practice_id)


@router.put("/practices/{practice_id}/genders", summary="練習日の編集の保存 (代表)", status_code=status.HTTP_204_NO_CONTENT)
def update_practice_genders(practice_id: str, data: PracticeGenderUpdateRequest, rep: Representative, db: DbDep) -> Response:
    try:
        PracticeService(db).update_practice_genders(rep, practice_id, data)
        db.commit()
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except Exception:
        db.rollback()
        raise


@router.delete("/practices/{practice_id}", summary="練習日の削除 (代表)", status_code=status.HTTP_204_NO_CONTENT)
def delete_practice(
    practice_id: str,
    rep: Representative,
    db: DbDep,
    force: Annotated[bool, Query()] = False,
) -> Response:
    PracticeService(db).delete_practice(rep, practice_id, force)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
