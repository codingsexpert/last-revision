from fastapi import APIRouter, Request
from app.core.config import settings
from app.core.supabase import check_supabase_health

router = APIRouter(tags=["health"])


@router.get("/health")
async def health_check(request: Request):
    """Return service health, config status, and Supabase connectivity."""
    supabase_status = check_supabase_health()
    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "environment": settings.APP_ENV,
        "trace_id": getattr(request.state, "trace_id", None),
        "config_loaded": {
            "supabase_configured": bool(settings.SUPABASE_URL and settings.SUPABASE_SERVICE_ROLE_KEY),
            "gemini_configured": bool(settings.GEMINI_API_KEY),
        },
        "supabase": supabase_status,
    }
