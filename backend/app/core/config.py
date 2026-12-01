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
    GEMINI_EXTRACT_MODEL: str = "gemini-3.5-flash-lite"
    GEMINI_ANSWER_MODEL: str = "gemini-3.5-flash-lite"

    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV_PATH),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()

FALLBACK_GEMINI_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.6-flash",
    "gemini-3.7-flash",
)

_GEMINI_CLIENTS: dict[int, object] = {}


def get_gemini_client(timeout_ms: int = 15_000):
    """Return a shared GenAI client keyed by HTTP timeout to reuse TLS connections."""
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not configured.")
    client = _GEMINI_CLIENTS.get(timeout_ms)
    if client is None:
        from google import genai
        from google.genai import types

        client = genai.Client(
            api_key=settings.GEMINI_API_KEY,
            http_options=types.HttpOptions(timeout=timeout_ms),
        )
        _GEMINI_CLIENTS[timeout_ms] = client
    return client


def get_candidate_models(primary: str) -> list[str]:
    """Return primary model followed by ordered fallback Gemini models."""
    return [primary] + [m for m in FALLBACK_GEMINI_MODELS if m != primary]
