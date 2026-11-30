from functools import lru_cache
from supabase import Client, create_client

from app.core.config import settings
from app.core.logging import get_logger

logger = get_logger("supabase")


@lru_cache(maxsize=1)
def get_supabase_client() -> Client:
    """Return a cached Supabase client initialized with the service role key."""
    if not settings.SUPABASE_URL or not settings.SUPABASE_SERVICE_ROLE_KEY:
        raise RuntimeError("Supabase URL or Service Role Key is not configured.")
    return create_client(settings.SUPABASE_URL, settings.SUPABASE_SERVICE_ROLE_KEY)


def check_supabase_health() -> dict:
    """Verify Supabase connectivity and whether core schema tables exist."""
    if not settings.SUPABASE_URL or not settings.SUPABASE_SERVICE_ROLE_KEY:
        return {"connected": False, "schema_ready": False, "detail": "Not configured"}

    try:
        client = get_supabase_client()
        client.table("papers").select("id").limit(1).execute()
        return {"connected": True, "schema_ready": True}
    except Exception as exc:
        msg = str(exc)
        # PostgREST returns PGRST205 / 42P01 when the connection works but table isn't created yet
        if "PGRST205" in msg or "does not exist" in msg or "Could not find the table" in msg:
            logger.warning("supabase_schema_missing", detail=msg)
            return {
                "connected": True,
                "schema_ready": False,
                "detail": "Run supabase/migrations/001_initial_schema.sql in Supabase SQL Editor",
            }
        logger.error("supabase_health_failed", error=msg)
        return {"connected": False, "schema_ready": False, "detail": msg}
