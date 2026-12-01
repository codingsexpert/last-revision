from datetime import datetime, timezone
from typing import Literal, Optional
import uuid
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.core.logging import get_logger
from app.core.supabase import get_supabase_client
from app.services.answer_generator import regenerate_question_answer

router = APIRouter(tags=["questions"])
logger = get_logger("questions")


class QuestionUpdatePayload(BaseModel):
    is_selected: Optional[bool] = None
    question_text: Optional[str] = None
    answer_md: Optional[str] = None
    marks: Optional[int] = None
    original_number: Optional[str] = None
    section: Optional[str] = None
    is_or_choice: Optional[bool] = None


class RegeneratePayload(BaseModel):
    action: Literal["regenerate", "shorten", "simplify"] = "regenerate"


class BulkSelectPayload(BaseModel):
    is_selected: bool


@router.patch("/api/questions/{question_id}")
async def update_question(question_id: str, payload: QuestionUpdatePayload):
    """Update question selection, text, marks, or numbering."""
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No fields provided to update.")

    updates["updated_at"] = datetime.now(timezone.utc).isoformat()
    supabase = get_supabase_client()
    try:
        res = (
            supabase.table("questions")
            .update(updates)
            .eq("id", question_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="Question not found.")
        logger.info("question_updated", question_id=question_id, fields=list(updates.keys()))
        return {"question": res.data[0]}
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("question_update_failed", question_id=question_id, error=str(exc))
        raise HTTPException(status_code=502, detail=f"Failed to update question: {exc}")


@router.post("/api/papers/{paper_id}/questions/select-all")
async def bulk_select_questions(paper_id: str, payload: BulkSelectPayload):
    """Select or deselect all questions for a paper."""
    supabase = get_supabase_client()
    try:
        res = (
            supabase.table("questions")
            .update(
                {
                    "is_selected": payload.is_selected,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                }
            )
            .eq("paper_id", paper_id)
            .execute()
        )
        logger.info(
            "questions_bulk_selected",
            paper_id=paper_id,
            is_selected=payload.is_selected,
            count=len(res.data or []),
        )
        return {"updated_count": len(res.data or []), "is_selected": payload.is_selected}
    except Exception as exc:
        logger.error("bulk_select_failed", paper_id=paper_id, error=str(exc))
        raise HTTPException(status_code=502, detail=f"Bulk select failed: {exc}")


@router.post("/api/questions/{question_id}/regenerate")
async def regenerate_single_question(
    question_id: str,
    payload: RegeneratePayload,
    request: Request,
):
    """Regenerate, shorten, or simplify a single question's answer."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    supabase = get_supabase_client()

    try:
        q_res = supabase.table("questions").select("*").eq("id", question_id).single().execute()
        question = q_res.data
        p_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id)")
            .eq("id", question["paper_id"])
            .single()
            .execute()
        )
        paper = p_res.data
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Question or paper not found: {exc}")

    runs = paper.get("pipeline_runs") or []
    job_id = runs[0]["id"] if runs else None

    try:
        new_answer = await regenerate_question_answer(
            question=question,
            subject=paper.get("subject") or "General",
            exam_mode=paper.get("exam_mode") or "university",
            paper_id=paper["id"],
            job_id=job_id,
            trace_id=trace_id,
            action=payload.action,
        )
        upd = (
            supabase.table("questions")
            .update(
                {
                    "answer_md": new_answer,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                }
            )
            .eq("id", question_id)
            .execute()
        )
        return {"question": upd.data[0], "trace_id": trace_id}
    except Exception as exc:
        logger.error("regenerate_failed", question_id=question_id, error=str(exc))
        raise HTTPException(status_code=500, detail=f"Regeneration failed: {exc}")
