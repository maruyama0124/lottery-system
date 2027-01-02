"""FastAPI アプリケーション — エントリーポイント

create_app() を分離してテスタビリティを確保する (backend-init 方針の踏襲)。
"""
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from src.api import auth, health, lottery, notifications, practice_months, results, usage, users, votes
from src.core.errors import AppError
from src.core import perf
from src.core.security import decode_token
import logging

API_PREFIX = "/api/v1"
logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """操作の記録を DB に書くスレッドを動かす (src/core/perf.py)。テストの TestClient は with で使わないので動かない"""
    from src.db.session import SessionLocal

    perf.start_writer(SessionLocal)
    yield
    perf.stop_writer()


def create_app() -> FastAPI:
    app = FastAPI(
        title="サークル練習参加抽選システム API",
        version="1.0.0",
        openapi_url=f"{API_PREFIX}/openapi.json",
        docs_url=f"{API_PREFIX}/docs",
        # Swagger の見出しの並び順。各 Router の tags と名前をそろえる
        openapi_tags=[{"name": name} for name in (
            "認証", "自分・名簿", "日程 (月と練習日)", "投票", "抽選", "結果と公開",
            "通知", "利用状況 (代表)", "定期実行・ヘルスチェック",
        )],
        lifespan=lifespan,
    )

    @app.exception_handler(AppError)
    async def app_error_handler(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "details": exc.details,
                }
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        """API設計書 §3 のエラー形式 (400 VALIDATION_ERROR) に変換する"""
        details = [
            {"field": ".".join(str(loc) for loc in e["loc"][1:]), "reason": e["type"]}
            for e in exc.errors()
        ]
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "入力内容に誤りがあります",
                    "details": details,
                }
            },
        )

    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(auth.router, prefix=API_PREFIX)
    # /users/me/... を /users/{user_id} より先に登録する
    app.include_router(notifications.router, prefix=API_PREFIX)
    app.include_router(users.router, prefix=API_PREFIX)
    app.include_router(practice_months.router, prefix=API_PREFIX)
    app.include_router(votes.router, prefix=API_PREFIX)
    app.include_router(lottery.router, prefix=API_PREFIX)
    app.include_router(results.router, prefix=API_PREFIX)
    app.include_router(usage.router, prefix=API_PREFIX)

    app.add_middleware(PerfMiddleware)
    return app


def _user_id(scope) -> str | None:  # noqa: ANN001
    """誰の操作かを記録するため、Authorization の JWT から利用者の ID を取る。無効なら None"""
    for name, value in scope.get("headers", []):
        if name == b"authorization" and value.startswith(b"Bearer "):
            try:
                return decode_token(value[7:].decode()).get("sub")
            except Exception:  # noqa: BLE001
                return None
    return None


class PerfMiddleware:
    """API ごとの負荷を記録する (src/core/perf.py)。ルートの種類はルーティングの後に scope に入る"""

    def __init__(self, app) -> None:  # noqa: ANN001
        self.app = app

    async def __call__(self, scope, receive, send) -> None:  # noqa: ANN001
        if scope["type"] != "http" or scope["method"] in ("HEAD", "OPTIONS") or scope["path"] in perf.SKIP_PATHS:
            await self.app(scope, receive, send)
            return
        token = perf.start()
        status_code = 500

        async def send_wrapper(message) -> None:  # noqa: ANN001
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            # アプリの API に当たらないアクセス (ボットなど) は数えない
            route = getattr(scope.get("route"), "path", None)
            if route:
                perf.finish(token, scope["method"], route.removeprefix(API_PREFIX), status_code, _user_id(scope),
                            scope.get("path_params") or None)


app = create_app()
