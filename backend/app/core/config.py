from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV_PATH = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    """Application settings loaded from the root .env file."""

    APP_NAME: str = "Last Revision API"
    APP_VERSION: str = "0.1.0"
    APP_ENV: str = "development"
    LOG_LEVEL: str = "INFO"

    FRONTEND_URL: str = "http://localhost:3000"
    BACKEND_URL: str = "http://localhost:8000"

    SUPABASE_URL: str = ""
    SUPABASE_ANON_KEY: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_STORAGE_BUCKET: str = "question-papers"

    GEMINI_API_KEY: str = ""
    GEMINI_EXTRACT_MODEL: str = "gemini-3.5-flash"
    GEMINI_ANSWER_MODEL: str = "gemini-3.5-flash"

    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV_PATH),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()

FALLBACK_GEMINI_MODELS = (
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.7-flash",
)


def get_candidate_models(primary: str) -> list[str]:
    """Return primary model followed by ordered fallback Gemini models."""
    return [primary] + [m for m in FALLBACK_GEMINI_MODELS if m != primary]
