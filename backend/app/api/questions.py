from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.logging import get_logger
from app.core.supabase import get_supabase_client

router = APIRouter(tags=["questions"])
logger = get_logger("questions")


class QuestionUpdatePayload(BaseModel):
    is_selected: Optional[bool] = None
    question_text: Optional[str] = None
    marks: Optional[int] = None
    original_number: Optional[str] = None
    section: Optional[str] = None
    is_or_choice: Optional[bool] = None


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
