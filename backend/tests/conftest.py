"""テスト共通フィクスチャ — 専用DB (lottery_test) を使用し、テストごとに全テーブルを空にする"""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session, sessionmaker

from src.core.config import get_settings
from src.db import models  # noqa: F401  (Base.metadata へ登録)
from src.db.base import Base
from src.db.session import get_db
from src.main import create_app

TEST_DB_NAME = "lottery_test"


@pytest.fixture(scope="session")
def test_engine():
    settings = get_settings()
    admin_engine = create_engine(settings.database_url, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        exists = conn.execute(
            text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": TEST_DB_NAME}
        ).scalar()
        if not exists:
            conn.execute(text(f'CREATE DATABASE "{TEST_DB_NAME}"'))
    admin_engine.dispose()

    test_url = settings.database_url.rsplit("/", 1)[0] + f"/{TEST_DB_NAME}"
    engine = create_engine(test_url)
    Base.metadata.create_all(engine)
    # 永続化された専用テストDBにも今回の列変更を適用する。アプリDBは変更しない。
    if not next(c for c in inspect(engine).get_columns("practices") if c['name']=='capacity')['nullable']:
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        from migrations.versions.c8d4e2a6b913_capacity_from_grade_quotas import upgrade
        with engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                upgrade()
    if not any(c["name"] == "is_approved" for c in inspect(engine).get_columns("users")):
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        from migrations.versions.d7a3b5e9c104_add_is_approved_to_users import upgrade as add_approval
        with engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                add_approval()
    if not any(c["name"] == "apple_user_id" for c in inspect(engine).get_columns("users")):
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        from migrations.versions.e2b8c4f6a913_add_apple_user_id_to_users import upgrade as add_apple
        with engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                add_apple()
    if not any(c["name"] == "last_open_mode" for c in inspect(engine).get_columns("users")):
        # 通知のテーブルは create_all が作るので、users に足す列だけを適用する (D-086)
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        from migrations.versions.a4d8f2c6e1b7_add_push_notifications import add_open_mode_columns
        with engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                add_open_mode_columns()
    if inspect(engine).has_table("api_request_logs") and not any(
        c["name"] == "path_params" for c in inspect(engine).get_columns("api_request_logs")
    ):
        # 操作の記録の表は create_all が作るので、後から足した列だけを適用する
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        from migrations.versions.c2f7a8e5d913_add_path_params_to_api_request_logs import upgrade as add_path_params
        with engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                add_path_params()
    yield engine
    engine.dispose()


@pytest.fixture()
def db_session(test_engine) -> Session:
    with test_engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(text(f'TRUNCATE TABLE "{table.name}" CASCADE'))
    session_factory = sessionmaker(bind=test_engine, expire_on_commit=False)
    session = session_factory()
    yield session
    session.close()


@pytest.fixture()
def client(db_session: Session) -> TestClient:
    app = create_app()

    def override_get_db():
        yield db_session
        db_session.flush()

    app.dependency_overrides[get_db] = override_get_db
    return TestClient(app)


@pytest.fixture()
def make_user(db_session: Session):
    """テスト用ユーザー作成ヘルパー。(user_id, token) を返す

    LINE・Apple のログイン (D-042 / D-078) は外部サービスを使うため、ユーザーは LINE 登録として直接作成し
    アクセストークンも直接発行する。LINE ログイン自体は test_auth.py で検証する。
    """
    counter = {"n": 0}

    def _make(
        *,
        role: str = "member",
        gender: str = "male",
        grade: int = 2,
        is_manager: bool = False,
        is_observer: bool = False,
    ) -> tuple[str, str]:
        from src.core.ids import generate_id
        from src.core.security import create_access_token
        from src.db.models import User

        counter["n"] += 1
        user = User(
            id=generate_id("usr"),
            line_user_id=f"U{counter['n']:032d}",
            name=f"テスト 太郎{counter['n']}",
            grade=grade,
            gender=gender,
            is_manager=is_manager,
            is_observer=is_observer,
            role=role,
        )
        db_session.add(user)
        db_session.flush()
        return user.id, create_access_token(user.id, user.role, user.gender)

    return _make


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
