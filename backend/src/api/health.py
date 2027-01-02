"""ヘルスチェック"""
from fastapi import APIRouter

router = APIRouter(tags=["定期実行・ヘルスチェック"])


@router.get("/health", summary="ヘルスチェック")
def health() -> dict[str, str]:
    return {"status": "ok"}
