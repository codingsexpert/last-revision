from fastapi import APIRouter, HTTPException

from app.core.logging import get_logger
from app.core.supabase import get_supabase_client

router = APIRouter(prefix="/api/observability", tags=["observability"])
logger = get_logger("observability")


@router.get("/summary")
async def get_observability_summary():
    """Return aggregated pipeline run timings, AI token usage, and recent telemetry logs."""
    supabase = get_supabase_client()
    try:
        runs_res = (
            supabase.table("pipeline_runs")
            .select("id, paper_id, trace_id, status, page_count, questions_extracted, extract_ms, generate_ms, render_ms, total_ms, failed_stage, error_message, created_at")
            .order("created_at", desc=True)
            .limit(50)
            .execute()
        )
        ai_res = (
            supabase.table("ai_call_logs")
            .select("id, job_id, paper_id, trace_id, stage, model_name, prompt_version, input_tokens, output_tokens, total_tokens, estimated_cost_usd, latency_ms, retry_count, http_status, error_message, created_at")
            .order("created_at", desc=True)
            .limit(100)
            .execute()
        )

        runs = runs_res.data or []
        ai_logs = ai_res.data or []

        total_runs = len(runs)
        completed_runs = sum(1 for r in runs if r.get("status") == "completed")
        failed_runs = sum(1 for r in runs if r.get("status") == "failed")
        success_rate = round((completed_runs / total_runs) * 100, 1) if total_runs else 0.0

        def _avg(key: str) -> int:
            vals = [r[key] for r in runs if r.get(key) is not None]
            return round(sum(vals) / len(vals)) if vals else 0

        total_input_tokens = sum(l.get("input_tokens") or 0 for l in ai_logs)
        total_output_tokens = sum(l.get("output_tokens") or 0 for l in ai_logs)
        total_tokens = sum(l.get("total_tokens") or 0 for l in ai_logs)
        total_cost_usd = round(sum(float(l.get("estimated_cost_usd") or 0) for l in ai_logs), 6)
        total_retries = sum(l.get("retry_count") or 0 for l in ai_logs)
        rate_limit_hits = sum(1 for l in ai_logs if l.get("http_status") == 429)

        return {
            "pipeline_metrics": {
                "total_runs": total_runs,
                "completed_runs": completed_runs,
                "failed_runs": failed_runs,
                "success_rate_pct": success_rate,
                "avg_extract_ms": _avg("extract_ms"),
                "avg_generate_ms": _avg("generate_ms"),
                "avg_render_ms": _avg("render_ms"),
                "avg_total_ms": _avg("total_ms"),
            },
            "ai_metrics": {
                "total_calls": len(ai_logs),
                "total_input_tokens": total_input_tokens,
                "total_output_tokens": total_output_tokens,
                "total_tokens": total_tokens,
                "total_estimated_cost_usd": total_cost_usd,
                "total_retries": total_retries,
                "rate_limit_hits": rate_limit_hits,
            },
            "recent_runs": runs[:15],
            "recent_ai_calls": ai_logs[:20],
        }
    except Exception as exc:
        logger.error("observability_summary_failed", error=str(exc))
        raise HTTPException(status_code=502, detail=f"Failed to load observability summary: {exc}")
