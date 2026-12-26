"""Application configuration — reads from environment / .env file."""
from __future__ import annotations

import os
os.environ["DISABLE_SQLALCHEMY_CEXT"] = "1"

from typing import List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── Application ───────────────────────────────────────────────────────────
    APP_NAME: str = "Sunset Group Dashboard"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False

    # ── Database ──────────────────────────────────────────────────────────────
    DATABASE_URL: str = "sqlite+aiosqlite:///./sunset_dashboard.db"

    # ── Security ──────────────────────────────────────────────────────────────
    SECRET_KEY: str = "CHANGE_ME_generate_a_strong_secret_key_here"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    ALGORITHM: str = "HS256"

    # ── CORS ──────────────────────────────────────────────────────────────────
    ALLOWED_ORIGINS: str = (
        "https://call.sunsetgroupbd.com,"
        "http://call.sunsetgroupbd.com,"
        "https://callapi.sunsetgroupbd.com,"
        "http://localhost:3000,"
        "http://127.0.0.1:3000"
    )

    # ── Cookies ───────────────────────────────────────────────────────────────
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"

    # ── Business ──────────────────────────────────────────────────────────────
    BUSINESS_TIMEZONE: str = "Asia/Dhaka"

    # ── Sunset Android app (call + app-usage upload) ──────────────────────────
    # Shared key the app sends as the X-App-Key header. Empty = app upload disabled.
    MOBILE_APP_KEY: str = ""
    # Office hours (Dhaka) used to split app usage into office / outside time
    APP_OFFICE_START: str = "10:00"
    APP_OFFICE_END: str = "19:00"
    # Weekly off days, Python weekday numbers (Mon=0 … Fri=4), comma separated
    APP_OFFICE_OFF_DAYS: str = ""  # no weekly off day; e.g. "4" would make Friday all outside-office

    # ── External CRM (Somikoron CRM Integration) ──────────────────────────────
    CRM_BASE_URL: str = "https://sunset.somikoronitltd.com"
    CRM_LOGIN_URL: str = "https://sunset.somikoronitltd.com/login"
    CRM_LEADS_URL: str = "https://sunset.somikoronitltd.com/crm-module/lead_data"
    CRM_USERNAME: str = ""
    CRM_PASSWORD: str = ""
    CRM_USERNAME_FIELD: str = "email"
    CRM_PASSWORD_FIELD: str = "password"
    CRM_AUTH_TOKEN: str = ""

    # ── Sunset CRM: New Assignment leads (crm.sunsetgroup.tech) ───────────────
    # The server logs in with a CRM Job ID + password and pulls the leads that are
    # in the CRM's "New Assignment" stage. Put these only in the server's .env.
    SUNSET_CRM_URL: str = "https://crm.sunsetgroup.tech"
    SUNSET_CRM_JOB_ID: str = ""
    SUNSET_CRM_PASSWORD: str = ""
    SUNSET_CRM_TOKEN: str = ""  # optional fixed token, for a quick test only (it expires)
    SUNSET_CRM_SYNC_MINUTES: int = 2  # 0 = no automatic sync (admins can still press Sync now)
    LEAD_EXCHANGE_MINUTES: int = 5  # Lead Exchange + Junk check; 0 = off (admins can still press Run now)

    @property
    def allowed_origins_list(self) -> List[str]:
        origins = [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]
        for default_domain in (
            "https://call.sunsetgroupbd.com",
            "http://call.sunsetgroupbd.com",
            "https://callapi.sunsetgroupbd.com",
        ):
            if default_domain not in origins:
                origins.append(default_domain)
        return origins

    @property
    def is_sqlite(self) -> bool:
        return self.DATABASE_URL.startswith("sqlite")

    @property
    def async_database_url(self) -> str:
        """Return an async-compatible database URL."""
        url = self.DATABASE_URL
        if url.startswith("postgresql://"):
            return url.replace("postgresql://", "postgresql+asyncpg://", 1)
        if url.startswith("postgres://"):
            return url.replace("postgres://", "postgresql+asyncpg://", 1)
        if url.startswith("sqlite://") and not url.startswith("sqlite+aiosqlite://"):
            return url.replace("sqlite://", "sqlite+aiosqlite://", 1)
        return url


settings = Settings()
