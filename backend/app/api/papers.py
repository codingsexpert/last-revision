import re
import uuid
from typing import Literal
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from app.core.config import settings
from app.core.logging import get_logger
from app.core.supabase import get_supabase_client

router = APIRouter(prefix="/api/papers", tags=["papers"])
logger = get_logger("papers")

ALLOWED_MIME_TYPES = {
    "application/pdf": "pdf",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
}
MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024  # 20 MB


def _sanitize_filename(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", name or "paper")
    return cleaned[:120] or "paper"


@router.post("/upload")
async def upload_paper(
    request: Request,
    file: UploadFile = File(...),
    title: str = Form(...),
    subject: str = Form("General"),
    exam_mode: str = Form("university"),
    layout_mode: Literal["2x2_a4", "a6_booklet"] = Form("2x2_a4"),
    density: Literal["compact", "comfort"] = Form("compact"),
):
    """Validate and upload a question paper to Supabase Storage and initialize a pipeline run."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))

    content_type = (file.content_type or "").lower()
    if content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{content_type}'. Allowed: PDF, PNG, JPG, WEBP.",
        )

    file_bytes = await file.read()
    file_size = len(file_bytes)
    if file_size == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if file_size > MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"File exceeds maximum allowed size of {MAX_FILE_SIZE_BYTES // (1024 * 1024)} MB.",
        )

    paper_id = str(uuid.uuid4())
    safe_name = _sanitize_filename(file.filename or "paper")
    storage_path = f"uploads/{paper_id}/{safe_name}"
    file_ext = ALLOWED_MIME_TYPES[content_type]

    supabase = get_supabase_client()

    try:
        supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).upload(
            path=storage_path,
            file=file_bytes,
            file_options={"content-type": content_type, "upsert": "false"},
        )
    except Exception as exc:
        logger.error("storage_upload_failed", paper_id=paper_id, error=str(exc))
        raise HTTPException(status_code=502, detail=f"Storage upload failed: {exc}")

    try:
        paper_res = (
            supabase.table("papers")
            .insert(
                {
                    "id": paper_id,
                    "title": title.strip() or safe_name,
                    "subject": subject.strip() or "General",
                    "exam_mode": exam_mode.strip() or "university",
                    "source_file_path": storage_path,
                    "source_file_type": file_ext,
                    "layout_mode": layout_mode,
                    "density": density,
                }
            )
            .execute()
        )
        paper_row = paper_res.data[0]

        run_res = (
            supabase.table("pipeline_runs")
            .insert(
                {
                    "paper_id": paper_id,
                    "trace_id": trace_id,
                    "status": "uploaded",
                    "file_size_bytes": file_size,
                }
            )
            .execute()
        )
        run_row = run_res.data[0]
    except Exception as exc:
        logger.error("db_insert_failed", paper_id=paper_id, error=str(exc))
        raise HTTPException(status_code=502, detail=f"Database insert failed: {exc}")

    logger.info(
        "paper_uploaded",
        paper_id=paper_id,
        job_id=run_row["id"],
        file_type=file_ext,
        file_size_bytes=file_size,
        layout_mode=layout_mode,
    )

    return {
        "paper": paper_row,
        "job_id": run_row["id"],
        "status": run_row["status"],
        "trace_id": trace_id,
    }


@router.get("")
async def list_papers():
    """List recent uploaded papers with their latest pipeline run status."""
    supabase = get_supabase_client()
    try:
        papers_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id, status, questions_extracted, created_at)")
            .order("created_at", desc=True)
            .limit(20)
            .execute()
        )
        return {"papers": papers_res.data}
    except Exception as exc:
        logger.error("list_papers_failed", error=str(exc))
        raise HTTPException(status_code=502, detail=f"Failed to list papers: {exc}")


@router.get("/{paper_id}")
async def get_paper(paper_id: str):
    """Fetch a single paper, its latest pipeline run, and any extracted questions."""
    supabase = get_supabase_client()
    try:
        paper_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(*)")
            .eq("id", paper_id)
            .single()
            .execute()
        )
        questions_res = (
            supabase.table("questions")
            .select("*")
            .eq("paper_id", paper_id)
            .order("order_index")
            .execute()
        )
        return {
            "paper": paper_res.data,
            "questions": questions_res.data,
        }
    except Exception as exc:
        logger.error("get_paper_failed", paper_id=paper_id, error=str(exc))
        raise HTTPException(status_code=404, detail=f"Paper not found: {exc}")
