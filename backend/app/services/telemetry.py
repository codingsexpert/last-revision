from datetime import datetime, timezone
from typing import Optional

from app.core.logging import get_logger
from app.core.supabase import get_supabase_client

logger = get_logger("telemetry")

# Approximate Gemini 2.5 Flash pricing per 1M tokens (used for cost observability)
_INPUT_PRICE_PER_1M = 0.15
_OUTPUT_PRICE_PER_1M = 0.60


def estimate_cost_usd(input_tokens: int, output_tokens: int) -> float:
    """Estimate USD cost for a Gemini API call based on token counts."""
    cost = (input_tokens / 1_000_000) * _INPUT_PRICE_PER_1M + (
        output_tokens / 1_000_000
    ) * _OUTPUT_PRICE_PER_1M
    return round(cost, 6)


def log_ai_call(
    *,
    job_id: Optional[str],
    paper_id: str,
    trace_id: str,
    stage: str,
    model_name: str,
    prompt_version: str,
    input_tokens: int,
    output_tokens: int,
    latency_ms: int,
    retry_count: int = 0,
    http_status: int = 200,
    error_message: Optional[str] = None,
) -> None:
    """Persist AI call telemetry to Supabase ai_call_logs and emit a structured log."""
    total_tokens = input_tokens + output_tokens
    estimated_cost = estimate_cost_usd(input_tokens, output_tokens)

    logger.info(
        "ai_call_recorded",
        job_id=job_id,
        paper_id=paper_id,
        stage=stage,
        model=model_name,
        prompt_version=prompt_version,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        total_tokens=total_tokens,
        estimated_cost_usd=estimated_cost,
        latency_ms=latency_ms,
        retry_count=retry_count,
        http_status=http_status,
    )

    payload = {
        "job_id": job_id,
        "paper_id": paper_id,
        "trace_id": trace_id,
        "stage": stage,
        "model_name": model_name,
        "prompt_version": prompt_version,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens,
        "estimated_cost_usd": estimated_cost,
        "latency_ms": latency_ms,
        "retry_count": retry_count,
        "http_status": http_status,
        "error_message": error_message,
    }
    try:
        supabase = get_supabase_client()
        supabase.table("ai_call_logs").insert(payload).execute()
    except Exception as exc:
        if stage == "chat" and "ai_call_logs_stage_check" in str(exc):
            try:
                payload["stage"] = "regenerate"
                supabase.table("ai_call_logs").insert(payload).execute()
                return
            except Exception as inner_exc:
                logger.warning("ai_call_log_insert_failed", error=str(inner_exc))
                return
        logger.warning("ai_call_log_insert_failed", error=str(exc))


def update_pipeline_run(job_id: Optional[str], **fields) -> None:
    """Update pipeline_runs row with status, stage timings, or error details."""
    if not job_id:
        return
    payload = {**fields, "updated_at": datetime.now(timezone.utc).isoformat()}
    try:
        supabase = get_supabase_client()
        supabase.table("pipeline_runs").update(payload).eq("id", job_id).execute()
    except Exception as exc:
        logger.warning("pipeline_run_update_failed", job_id=job_id, error=str(exc))
