import re
import time
import uuid
from typing import Literal
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from app.core.config import settings
from app.core.logging import get_logger
from app.core.supabase import get_supabase_client
from app.services.answer_generator import generate_answers_batch
from app.services.extractor import extract_questions_with_gemini
from app.services.preprocessor import prepare_paper_images
from app.services.telemetry import update_pipeline_run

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


@router.post("/{paper_id}/extract")
async def extract_paper_questions(paper_id: str, request: Request):
    """Download paper from Supabase Storage, render pages, and extract questions via Gemini Vision."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    supabase = get_supabase_client()

    try:
        paper_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id, status)")
            .eq("id", paper_id)
            .single()
            .execute()
        )
        paper = paper_res.data
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Paper not found: {exc}")

    runs = paper.get("pipeline_runs") or []
    job_id = runs[0]["id"] if runs else None
    if not job_id:
        run_res = (
            supabase.table("pipeline_runs")
            .insert({"paper_id": paper_id, "trace_id": trace_id, "status": "extracting"})
            .execute()
        )
        job_id = run_res.data[0]["id"]
    else:
        update_pipeline_run(job_id, status="extracting", trace_id=trace_id)

    start = time.perf_counter()
    try:
        file_bytes = supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download(
            paper["source_file_path"]
        )
        pages = prepare_paper_images(file_bytes, paper["source_file_type"])
        extracted = extract_questions_with_gemini(
            pages=pages,
            paper_id=paper_id,
            job_id=job_id,
            trace_id=trace_id,
        )

        # Replace existing extracted questions for idempotency
        supabase.table("questions").delete().eq("paper_id", paper_id).execute()

        rows_to_insert = [
            {
                "paper_id": paper_id,
                "order_index": idx,
                "section": q.section,
                "original_number": q.original_number,
                "marks": q.marks,
                "is_or_choice": q.is_or_choice,
                "question_text": q.question_text,
                "is_selected": True,
            }
            for idx, q in enumerate(extracted)
        ]

        inserted_questions = []
        if rows_to_insert:
            q_res = supabase.table("questions").insert(rows_to_insert).execute()
            inserted_questions = q_res.data

        extract_ms = round((time.perf_counter() - start) * 1000)
        update_pipeline_run(
            job_id,
            status="extracted",
            page_count=len(pages),
            questions_extracted=len(inserted_questions),
            extract_ms=extract_ms,
            failed_stage=None,
            error_message=None,
        )

        logger.info(
            "paper_extracted",
            paper_id=paper_id,
            job_id=job_id,
            page_count=len(pages),
            questions_extracted=len(inserted_questions),
            extract_ms=extract_ms,
        )

        return {
            "paper_id": paper_id,
            "job_id": job_id,
            "status": "extracted",
            "page_count": len(pages),
            "questions_extracted": len(inserted_questions),
            "extract_ms": extract_ms,
            "questions": inserted_questions,
            "trace_id": trace_id,
        }
    except Exception as exc:
        extract_ms = round((time.perf_counter() - start) * 1000)
        update_pipeline_run(
            job_id,
            status="failed",
            extract_ms=extract_ms,
            failed_stage="extract",
            error_message=str(exc)[:500],
        )
        logger.error("paper_extraction_failed", paper_id=paper_id, job_id=job_id, error=str(exc))
        raise HTTPException(status_code=500, detail=f"Extraction failed: {exc}")


@router.post("/{paper_id}/generate-answers")
async def generate_paper_answers(paper_id: str, request: Request):
    """Generate marks-aware answers for all selected questions of a paper."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    supabase = get_supabase_client()

    try:
        paper_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id, status)")
            .eq("id", paper_id)
            .single()
            .execute()
        )
        paper = paper_res.data
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Paper not found: {exc}")

    q_res = (
        supabase.table("questions")
        .select("*")
        .eq("paper_id", paper_id)
        .eq("is_selected", True)
        .order("order_index")
        .execute()
    )
    selected_questions = q_res.data or []
    if not selected_questions:
        raise HTTPException(status_code=400, detail="No selected questions found to generate answers for.")

    runs = paper.get("pipeline_runs") or []
    job_id = runs[0]["id"] if runs else None
    update_pipeline_run(job_id, status="generating", trace_id=trace_id)

    start = time.perf_counter()
    try:
        results = await generate_answers_batch(
            questions=selected_questions,
            subject=paper.get("subject") or "General",
            exam_mode=paper.get("exam_mode") or "university",
            paper_id=paper_id,
            job_id=job_id,
            trace_id=trace_id,
        )

        for q_id, answer_md in results:
            supabase.table("questions").update({"answer_md": answer_md}).eq("id", q_id).execute()

        generate_ms = round((time.perf_counter() - start) * 1000)
        update_pipeline_run(
            job_id,
            status="generated",
            generate_ms=generate_ms,
            failed_stage=None,
            error_message=None,
        )

        updated_q_res = (
            supabase.table("questions")
            .select("*")
            .eq("paper_id", paper_id)
            .order("order_index")
            .execute()
        )

        logger.info(
            "answers_generated",
            paper_id=paper_id,
            job_id=job_id,
            generated_count=len(results),
            generate_ms=generate_ms,
        )

        return {
            "paper_id": paper_id,
            "job_id": job_id,
            "status": "generated",
            "generated_count": len(results),
            "generate_ms": generate_ms,
            "questions": updated_q_res.data or [],
            "trace_id": trace_id,
        }
    except Exception as exc:
        generate_ms = round((time.perf_counter() - start) * 1000)
        update_pipeline_run(
            job_id,
            status="failed",
            generate_ms=generate_ms,
            failed_stage="generate",
            error_message=str(exc)[:500],
        )
        logger.error("answer_generation_failed", paper_id=paper_id, job_id=job_id, error=str(exc))
        raise HTTPException(status_code=500, detail=f"Answer generation failed: {exc}")

