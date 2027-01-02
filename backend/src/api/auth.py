"""認証エンドポイント (openapi.yaml: /auth/*)

ログイン手段は LINE ログイン (D-021 / D-042) と Apple でサインイン (D-078)。代表もメンバーと同じ経路で入り、
代表権限は後から付与される。
"""
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from src.db.session import get_db
from src.schemas.auth import (
    AppleLoginRequest,
    AppleRegisterRequest,
    LineLoginRequest,
    LineLoginResponse,
    LineRegisterRequest,
    TokenResponse,
)
from src.services.auth_service import AuthService

router = APIRouter(prefix="/auth", tags=["認証"])

DbDep = Annotated[Session, Depends(get_db)]


@router.post("/line/login", summary="LINE でログイン", response_model=LineLoginResponse)
def line_login(data: LineLoginRequest, db: DbDep) -> LineLoginResponse:
    """LIFF の ID トークンでログインする (D-021)。未登録なら registered=False を返す"""
    return AuthService(db).line_login(data.id_token)


@router.post("/line/register", summary="LINE で初回登録", status_code=status.HTTP_201_CREATED, response_model=TokenResponse)
def line_register(data: LineRegisterRequest, db: DbDep) -> TokenResponse:
    """初回登録 (D-021)。本名・学年・性別を受け取り、そのままログイン状態にする"""
    return AuthService(db).line_register(data)


@router.post("/apple/login", summary="Apple でログイン", response_model=LineLoginResponse)
def apple_login(data: AppleLoginRequest, db: DbDep) -> LineLoginResponse:
    """Apple の ID トークンでログインする (D-078)。未登録なら registered=False を返す"""
    return AuthService(db).apple_login(data.id_token, data.nonce)


@router.post("/apple/register", summary="Apple で初回登録", status_code=status.HTTP_201_CREATED, response_model=TokenResponse)
def apple_register(data: AppleRegisterRequest, db: DbDep) -> TokenResponse:
    """Apple での初回登録 (D-078)。項目は LINE と同じ"""
    return AuthService(db).apple_register(data)
