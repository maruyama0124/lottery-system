"""アプリケーション設定 (環境変数から読み込み)"""
from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # 本番 (Supabase / Render) は接続文字列を1本で渡してくるため、
    # DATABASE_URL があればそれを優先し、なければ下の DB_* から組み立てる
    db_url: str = Field(default="", validation_alias="DATABASE_URL")

    db_host: str = "postgres"
    db_port: int = 5432
    db_user: str = "postgres"
    db_password: str = "password"
    db_name: str = "lottery_db"

    jwt_secret: str
    jwt_expires_minutes: int = 43200  # 30日

    # LINE ログイン (D-021)。ID トークンの検証時に client_id として送る
    line_channel_id: str = ""

    # Apple でサインイン (D-078)。ID トークンの aud として受け入れる値。
    # Web は Services ID、将来 iOS ネイティブで受ける場合は Bundle ID をカンマ区切りで足す
    apple_client_ids: str = ""

    @property
    def apple_audiences(self) -> list[str]:
        return [v.strip() for v in self.apple_client_ids.split(",") if v.strip()]

    # 通知 (D-086)。iOS アプリへは APNs、ブラウザへは Web Push で送る。未設定の送り先には送らない
    # APNs の認証キー (.p8) の中身は改行ごと環境変数に入れる。鍵はリポジトリに置かない
    apns_key_id: str = ""
    apns_team_id: str = ""
    apns_private_key: str = ""
    apns_bundle_id: str = "com.ryoyamaruyama.lottery-system"
    # VAPID の鍵の組 (base64url)。公開鍵はブラウザにも渡す公開情報
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "mailto:ryoya.maruyama.0124@gmail.com"
    # 定期実行 (GitHub Actions) が通知の API を呼ぶときの合言葉
    cron_secret: str = ""
    # 利用状況の画面でサーバーの負荷を見るための Render の API キー (Monitoring の Read だけを許可したもの)。
    # 未設定なら Render の数字は出さない
    render_api_key: str = ""
    render_service_id: str = ""
    # 操作の記録 (api_request_logs) に保存しない利用者の ID。カンマ区切り。開発者自身の操作を数字に混ぜないため
    perf_exclude_user_ids: str = ""

    port: int = 8000

    @property
    def database_url(self) -> str:
        if self.db_url:
            # Supabase / Render が返す postgresql:// (または postgres://) を
            # SQLAlchemy + psycopg3 が解釈できる形に揃える
            for prefix in ("postgresql://", "postgres://"):
                if self.db_url.startswith(prefix):
                    return "postgresql+psycopg://" + self.db_url[len(prefix):]
            return self.db_url
        return (
            f"postgresql+psycopg://{self.db_user}:{self.db_password}"
            f"@{self.db_host}:{self.db_port}/{self.db_name}"
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
