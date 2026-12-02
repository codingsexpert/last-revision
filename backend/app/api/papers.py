import asyncio
from datetime import datetime, timezone
import json
import re
import time
import uuid
from typing import Literal, Optional
from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel
import pymupdf

from app.core.config import settings
from app.core.logging import get_logger
from app.core.supabase import get_supabase_client
from app.services.answer_generator import (
    generate_answers_batch,
    generate_answers_with_progress,
)
from app.services.extractor import extract_paper_with_gemini, extract_questions_with_gemini
from app.services.paper_chat import run_paper_chat
from app.services.pdf_engine import generate_revision_pdf
from app.services.preprocessor import prepare_paper_images, prepare_paper_input
from app.services.telemetry import update_pipeline_run

router = APIRouter(prefix="/api/papers", tags=["papers"])
logger = get_logger("papers")

# Short-lived cache so stream-pipeline skips re-downloading newly uploaded files from Supabase Storage.
_UPLOAD_CACHE: dict[str, tuple[float, bytes]] = {}
_UPLOAD_CACHE_TTL_S = 300.0
_UPLOAD_CACHE_MAX = 16


def _cache_upload_bytes(paper_id: str, data: bytes) -> None:
    now = time.monotonic()
    expired = [k for k, (ts, _) in _UPLOAD_CACHE.items() if now - ts > _UPLOAD_CACHE_TTL_S]
    for k in expired:
        _UPLOAD_CACHE.pop(k, None)
    while len(_UPLOAD_CACHE) >= _UPLOAD_CACHE_MAX:
        oldest = next(iter(_UPLOAD_CACHE))
        _UPLOAD_CACHE.pop(oldest, None)
    _UPLOAD_CACHE[paper_id] = (now, data)


def _pop_cached_upload_bytes(paper_id: str) -> Optional[bytes]:
    entry = _UPLOAD_CACHE.pop(paper_id, None)
    if not entry:
        return None
    ts, data = entry
    if time.monotonic() - ts > _UPLOAD_CACHE_TTL_S:
        return None
    return data


# In-memory caches for instant Download PDF & zero-wait Preview 2x2 sheet rendering.
_PDF_CACHE: dict[tuple[str, str], tuple[float, bytes]] = {}
_PREVIEW_CACHE: dict[tuple[str, str], tuple[float, list[bytes]]] = {}
_PREVIEW_LOCKS: dict[tuple[str, str], asyncio.Lock] = {}
_EXPORT_CACHE_TTL_S = 900.0
_EXPORT_CACHE_MAX = 16


def _evict_expired_exports(now: float) -> None:
    for cache in (_PDF_CACHE, _PREVIEW_CACHE):
        expired = [k for k, (ts, _) in cache.items() if now - ts > _EXPORT_CACHE_TTL_S]
        for k in expired:
            cache.pop(k, None)
        while len(cache) >= _EXPORT_CACHE_MAX:
            cache.pop(next(iter(cache)), None)


def _store_pdf_and_previews(paper_id: str, layout_mode: str, pdf_bytes: bytes) -> list[bytes]:
    """Cache exported PDF bytes and pre-render all A4 sheet PNGs in memory for instant previews."""
    now = time.monotonic()
    _evict_expired_exports(now)
    key = (paper_id, layout_mode)
    _PDF_CACHE[key] = (now, pdf_bytes)

    sheet_pngs: list[bytes] = []
    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
        for page in doc:
            pix = page.get_pixmap(dpi=135, alpha=False)
            sheet_pngs.append(pix.tobytes("png"))

    _PREVIEW_CACHE[key] = (now, sheet_pngs)
    return sheet_pngs


def _get_cached_pdf(paper_id: str, layout_mode: str) -> Optional[bytes]:
    entry = _PDF_CACHE.get((paper_id, layout_mode))
    if not entry:
        return None
    ts, data = entry
    if time.monotonic() - ts > _EXPORT_CACHE_TTL_S:
        _PDF_CACHE.pop((paper_id, layout_mode), None)
        return None
    return data


def _get_cached_previews(paper_id: str, layout_mode: str) -> Optional[list[bytes]]:
    entry = _PREVIEW_CACHE.get((paper_id, layout_mode))
    if not entry:
        return None
    ts, sheets = entry
    if time.monotonic() - ts > _EXPORT_CACHE_TTL_S:
        _PREVIEW_CACHE.pop((paper_id, layout_mode), None)
        return None
    return sheets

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

    def _upload_storage():
        return get_supabase_client().storage.from_(settings.SUPABASE_STORAGE_BUCKET).upload(
            path=storage_path,
            file=file_bytes,
            file_options={"content-type": content_type, "upsert": "false"},
        )

    def _insert_db():
        sb = get_supabase_client()
        paper_res = (
            sb.table("papers")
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
            sb.table("pipeline_runs")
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
        return paper_row, run_res.data[0]

    try:
        _, (paper_row, run_row) = await asyncio.gather(
            asyncio.to_thread(_upload_storage),
            asyncio.to_thread(_insert_db),
        )
    except Exception as exc:
        logger.error("upload_failed", paper_id=paper_id, error=str(exc))
        raise HTTPException(status_code=502, detail=f"Upload failed: {exc}")

    _cache_upload_bytes(paper_id, file_bytes)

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


class ExportPdfPayload(BaseModel):
    layout_mode: Optional[Literal["2x2_a4", "a6_booklet"]] = None
    density: Optional[Literal["compact", "comfort"]] = None


@router.post("/{paper_id}/export-pdf")
async def export_paper_pdf(
    paper_id: str,
    request: Request,
    payload: Optional[ExportPdfPayload] = None,
):
    """Render 2x2 A4 or A6 Pocket Booklet PDF, upload to Supabase Storage, and return download URL."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    supabase = get_supabase_client()

    try:
        paper_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id, extract_ms, generate_ms)")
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
    questions = q_res.data or []
    answered = [q for q in questions if q.get("answer_md")]
    if not answered:
        raise HTTPException(status_code=400, detail="No answered questions found to export.")

    layout_mode = (payload.layout_mode if payload and payload.layout_mode else paper.get("layout_mode")) or "2x2_a4"
    density = (payload.density if payload and payload.density else paper.get("density")) or "compact"

    runs = paper.get("pipeline_runs") or []
    job_id = runs[0]["id"] if runs else None
    update_pipeline_run(job_id, status="rendering", trace_id=trace_id)

    start = time.perf_counter()
    try:
        pdf_bytes, sheet_count, mini_page_count = await generate_revision_pdf(
            paper_title=paper.get("title") or "Last Revision",
            questions=answered,
            layout_mode=layout_mode,
            density=density,
        )
        asyncio.create_task(
            asyncio.to_thread(_store_pdf_and_previews, paper_id, layout_mode, pdf_bytes)
        )

        export_path = f"exports/{paper_id}/last-revision-{layout_mode}.pdf"
        supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).upload(
            path=export_path,
            file=pdf_bytes,
            file_options={"content-type": "application/pdf", "upsert": "true"},
        )
        supabase.table("papers").update(
            {
                "output_pdf_path": export_path,
                "layout_mode": layout_mode,
                "density": density,
            }
        ).eq("id", paper_id).execute()

        render_ms = round((time.perf_counter() - start) * 1000)
        extract_ms = (runs[0].get("extract_ms") or 0) if runs else 0
        generate_ms = (runs[0].get("generate_ms") or 0) if runs else 0
        total_ms = extract_ms + generate_ms + render_ms

        update_pipeline_run(
            job_id,
            status="completed",
            render_ms=render_ms,
            total_ms=total_ms,
            failed_stage=None,
            error_message=None,
        )

        logger.info(
            "pdf_exported",
            paper_id=paper_id,
            job_id=job_id,
            layout_mode=layout_mode,
            sheet_count=sheet_count,
            mini_page_count=mini_page_count,
            render_ms=render_ms,
        )

        return {
            "paper_id": paper_id,
            "job_id": job_id,
            "status": "completed",
            "layout_mode": layout_mode,
            "density": density,
            "sheet_count": sheet_count,
            "mini_page_count": mini_page_count,
            "render_ms": render_ms,
            "download_url": f"/api/papers/{paper_id}/download-pdf?layout_mode={layout_mode}",
            "trace_id": trace_id,
        }
    except Exception as exc:
        render_ms = round((time.perf_counter() - start) * 1000)
        update_pipeline_run(
            job_id,
            status="failed",
            render_ms=render_ms,
            failed_stage="render",
            error_message=str(exc)[:500],
        )
        logger.error("pdf_export_failed", paper_id=paper_id, job_id=job_id, error=str(exc))
        raise HTTPException(status_code=500, detail=f"PDF export failed: {exc}")


@router.get("/{paper_id}/download-pdf")
async def download_paper_pdf(
    paper_id: str,
    layout_mode: Optional[Literal["2x2_a4", "a6_booklet"]] = Query(default=None),
):
    """Stream the exported PDF from Supabase Storage."""
    supabase = get_supabase_client()
    try:
        paper_res = supabase.table("papers").select("*").eq("id", paper_id).single().execute()
        paper = paper_res.data
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Paper not found: {exc}")

    mode = layout_mode or paper.get("layout_mode") or "2x2_a4"
    pdf_bytes = _get_cached_pdf(paper_id, mode)
    if pdf_bytes is None:
        export_path = paper.get("output_pdf_path") or f"exports/{paper_id}/last-revision-{mode}.pdf"
        try:
            pdf_bytes = supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download(export_path)
            _PDF_CACHE[(paper_id, mode)] = (time.monotonic(), pdf_bytes)
        except Exception as exc:
            raise HTTPException(status_code=404, detail=f"Exported PDF not found: {exc}")

    safe_slug = _sanitize_filename(paper.get("title") or "last-revision")
    filename = f"{safe_slug}-{mode}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{paper_id}/preview-sheet/{sheet_num}")
async def preview_pdf_sheet(
    paper_id: str,
    sheet_num: int,
    layout_mode: Optional[Literal["2x2_a4", "a6_booklet"]] = Query(default=None),
):
    """Serve pre-rendered or RAM-cached crisp PNG preview of an exported A4 sheet."""
    if sheet_num < 1:
        raise HTTPException(status_code=400, detail="sheet_num must be >= 1")

    mode = layout_mode or "2x2_a4"
    cached_sheets = _get_cached_previews(paper_id, mode)
    if cached_sheets is not None:
        if sheet_num > len(cached_sheets):
            raise HTTPException(status_code=404, detail="Sheet index out of range.")
        return Response(
            content=cached_sheets[sheet_num - 1],
            media_type="image/png",
            headers={"Cache-Control": "public, max-age=300"},
        )

    lock = _PREVIEW_LOCKS.setdefault((paper_id, mode), asyncio.Lock())
    async with lock:
        cached_sheets = _get_cached_previews(paper_id, mode)
        if cached_sheets is None:
            pdf_bytes = _get_cached_pdf(paper_id, mode)
            if pdf_bytes is None:
                def _download_pdf_for_preview() -> bytes:
                    sb = get_supabase_client()
                    primary_path = f"exports/{paper_id}/last-revision-{mode}.pdf"
                    try:
                        return sb.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download(primary_path)
                    except Exception:
                        paper_res = sb.table("papers").select("output_pdf_path, layout_mode").eq("id", paper_id).single().execute()
                        p = paper_res.data or {}
                        fallback_path = p.get("output_pdf_path")
                        if not fallback_path:
                            raise HTTPException(status_code=404, detail="Exported PDF not found.")
                        return sb.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download(fallback_path)

                try:
                    pdf_bytes = await asyncio.to_thread(_download_pdf_for_preview)
                except HTTPException:
                    raise
                except Exception as exc:
                    raise HTTPException(status_code=404, detail=f"Exported PDF not found: {exc}")

            cached_sheets = await asyncio.to_thread(
                _store_pdf_and_previews, paper_id, mode, pdf_bytes
            )

    if sheet_num > len(cached_sheets):
        raise HTTPException(status_code=404, detail="Sheet index out of range.")

    return Response(
        content=cached_sheets[sheet_num - 1],
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=300"},
    )


class ChatMessageItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class PaperChatRequest(BaseModel):
    message: str
    history: list[ChatMessageItem] = []


@router.post("/{paper_id}/chat")
async def chat_with_paper(
    paper_id: str,
    payload: PaperChatRequest,
    request: Request,
):
    """ChatGPT-style conversational assistant to ask doubts or edit answers (English / Hinglish)."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    user_msg = payload.message.strip()
    if not user_msg:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    supabase = get_supabase_client()
    try:
        paper_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id)")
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
        .order("order_index")
        .execute()
    )
    questions = q_res.data or []
    valid_ids = {q["id"] for q in questions}
    runs = paper.get("pipeline_runs") or []
    job_id = runs[0]["id"] if runs else None

    try:
        chat_result = await asyncio.to_thread(
            run_paper_chat,
            message=user_msg,
            history=[m.model_dump() for m in payload.history],
            paper=paper,
            questions=questions,
            job_id=job_id,
            trace_id=trace_id,
        )

        updated_ids: list[str] = []
        now_iso = datetime.now(timezone.utc).isoformat()
        for upd in chat_result.updates:
            if upd.question_id in valid_ids and upd.answer_md.strip():
                supabase.table("questions").update(
                    {"answer_md": upd.answer_md.strip(), "updated_at": now_iso}
                ).eq("id", upd.question_id).execute()
                updated_ids.append(upd.question_id)

        refreshed = (
            supabase.table("questions")
            .select("*")
            .eq("paper_id", paper_id)
            .order("order_index")
            .execute()
        )

        logger.info(
            "paper_chat_completed",
            paper_id=paper_id,
            updated_count=len(updated_ids),
        )

        return {
            "reply": chat_result.reply,
            "updated_question_ids": updated_ids,
            "questions": refreshed.data or [],
            "trace_id": trace_id,
        }
    except Exception as exc:
        logger.error("paper_chat_failed", paper_id=paper_id, error=str(exc))
        raise HTTPException(status_code=500, detail=f"Chat failed: {exc}")


def _sse_event(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


class StreamPipelineRequest(BaseModel):
    user_instruction: str = ""
    layout_mode: Optional[Literal["2x2_a4", "a6_booklet"]] = None
    density: Optional[Literal["compact", "comfort"]] = None


@router.post("/{paper_id}/stream-pipeline")
async def stream_paper_pipeline(
    paper_id: str,
    request: Request,
    payload: Optional[StreamPipelineRequest] = None,
):
    """Stream Extract -> Parallel Answer Generation -> Micro PDF Export progress via SSE."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    supabase = get_supabase_client()

    try:
        paper_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id)")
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

    layout_mode = (payload.layout_mode if payload and payload.layout_mode else paper.get("layout_mode")) or "2x2_a4"
    density = (payload.density if payload and payload.density else paper.get("density")) or "compact"
    user_instruction = (payload.user_instruction if payload else "") or ""

    async def event_generator():
        total_start = time.perf_counter()
        extract_ms = 0
        generate_ms = 0
        render_ms = 0
        active_step_id = "extract"
        def _bg_update_run(**kwargs):
            return asyncio.create_task(asyncio.to_thread(update_pipeline_run, job_id, **kwargs))

        try:
            # Stage 1: Extract text & questions
            _bg_update_run(status="extracting", trace_id=trace_id)
            yield _sse_event({
                "type": "step",
                "id": "extract",
                "state": "active",
                "label": "Extracting text & question numbering",
                "detail": "Reading document & preserving exact question order...",
            })
            t0 = time.perf_counter()
            file_bytes = _pop_cached_upload_bytes(paper_id)
            if file_bytes is None:
                file_bytes = await asyncio.to_thread(
                    lambda: get_supabase_client()
                    .storage.from_(settings.SUPABASE_STORAGE_BUCKET)
                    .download(paper["source_file_path"])
                )
            pages, extracted_text, page_count = await asyncio.to_thread(
                prepare_paper_input, file_bytes, paper["source_file_type"]
            )
            parsed_paper = await asyncio.to_thread(
                extract_paper_with_gemini,
                pages=pages,
                paper_id=paper_id,
                job_id=job_id,
                trace_id=trace_id,
                extracted_text=extracted_text,
                paper_title=paper.get("title") or "",
            )
            extracted = parsed_paper.questions
            detected_subject = (parsed_paper.detected_subject or "").strip()
            effective_subject = (
                detected_subject
                if detected_subject and (not paper.get("subject") or paper.get("subject") == "General")
                else (paper.get("subject") or "General")
            )
            if effective_subject != paper.get("subject"):
                asyncio.create_task(
                    asyncio.to_thread(
                        lambda subj=effective_subject: get_supabase_client()
                        .table("papers")
                        .update({"subject": subj})
                        .eq("id", paper_id)
                        .execute()
                    )
                )

            def _save_extracted_questions():
                sb = get_supabase_client()
                sb.table("questions").delete().eq("paper_id", paper_id).execute()
                rows = [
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
                if not rows:
                    return []
                return sb.table("questions").insert(rows).execute().data or []

            inserted = await asyncio.to_thread(_save_extracted_questions)

            extract_ms = round((time.perf_counter() - t0) * 1000)
            _bg_update_run(
                status="extracted",
                page_count=page_count,
                questions_extracted=len(inserted),
                extract_ms=extract_ms,
            )

            if not inserted:
                raise RuntimeError("No readable questions found in the uploaded file.")

            yield _sse_event({
                "type": "step",
                "id": "extract",
                "state": "done",
                "label": "Extracted questions cleanly",
                "detail": f"{len(inserted)} question(s) from {page_count} page(s)",
                "duration_ms": extract_ms,
            })
            yield _sse_event({
                "type": "questions",
                "page_count": page_count,
                "questions": inserted,
            })

            # Stage 2: High-concurrency parallel answer generation
            active_step_id = "answers"
            _bg_update_run(status="generating", trace_id=trace_id)
            total_q = len(inserted)
            yield _sse_event({
                "type": "step",
                "id": "answers",
                "state": "active",
                "label": "Generating concise exam answers",
                "detail": f"Solving {total_q} question(s) concurrently...",
                "completed": 0,
                "total": total_q,
            })

            t1 = time.perf_counter()
            q_map = {q["id"]: q for q in inserted}
            completed_count = 0
            topic_preview = "; ".join(
                f"{q['original_number']} {q['question_text'][:55]}"
                for q in inserted[:16]
            )
            paper_context = f"Title: {paper.get('title') or ''} | Topics: {topic_preview}"

            async for q_id, orig_num, answer_md in generate_answers_with_progress(
                questions=inserted,
                subject=effective_subject,
                exam_mode=paper.get("exam_mode") or "university",
                paper_id=paper_id,
                job_id=job_id,
                trace_id=trace_id,
                user_instruction=user_instruction,
                paper_context=paper_context,
                max_concurrency=8,
            ):
                if q_id in q_map:
                    q_map[q_id]["answer_md"] = answer_md
                completed_count += 1
                yield _sse_event({
                    "type": "step",
                    "id": "answers",
                    "state": "active",
                    "label": "Generating concise exam answers",
                    "detail": f"Solved {orig_num} ({completed_count}/{total_q})",
                    "completed": completed_count,
                    "total": total_q,
                })

            # Persist all generated answers to Supabase in one batch upsert
            if inserted:
                await asyncio.to_thread(
                    lambda: supabase.table("questions").upsert(inserted).execute()
                )

            generate_ms = round((time.perf_counter() - t1) * 1000)
            _bg_update_run(status="generated", generate_ms=generate_ms)
            yield _sse_event({
                "type": "step",
                "id": "answers",
                "state": "done",
                "label": "Generated all exam answers",
                "detail": f"{completed_count}/{total_q} answers ready",
                "completed": completed_count,
                "total": total_q,
                "duration_ms": generate_ms,
            })

            # Stage 3: Warm-browser Micro PDF Rendering
            active_step_id = "pdf"
            _bg_update_run(status="rendering", trace_id=trace_id)
            layout_label = "A6 Pocket Booklet" if layout_mode == "a6_booklet" else "2×2 A4 micro PDF"
            yield _sse_event({
                "type": "step",
                "id": "pdf",
                "state": "active",
                "label": f"Packing {layout_label}",
                "detail": "Rendering vector mini-pages with subtle cut guides...",
            })
            t2 = time.perf_counter()
            pdf_bytes, sheet_count, mini_page_count = await generate_revision_pdf(
                paper_title=paper.get("title") or "Last Revision",
                questions=inserted,
                layout_mode=layout_mode,
                density=density,
            )
            asyncio.create_task(
                asyncio.to_thread(_store_pdf_and_previews, paper_id, layout_mode, pdf_bytes)
            )
            export_path = f"exports/{paper_id}/last-revision-{layout_mode}.pdf"
            await asyncio.gather(
                asyncio.to_thread(
                    lambda: get_supabase_client()
                    .storage.from_(settings.SUPABASE_STORAGE_BUCKET)
                    .upload(
                        path=export_path,
                        file=pdf_bytes,
                        file_options={"content-type": "application/pdf", "upsert": "true"},
                    )
                ),
                asyncio.to_thread(
                    lambda: get_supabase_client()
                    .table("papers")
                    .update(
                        {
                            "output_pdf_path": export_path,
                            "layout_mode": layout_mode,
                            "density": density,
                        }
                    )
                    .eq("id", paper_id)
                    .execute()
                ),
            )

            render_ms = round((time.perf_counter() - t2) * 1000)
            total_ms = round((time.perf_counter() - total_start) * 1000)
            update_pipeline_run(
                job_id,
                status="completed",
                render_ms=render_ms,
                total_ms=total_ms,
                failed_stage=None,
                error_message=None,
            )

            yield _sse_event({
                "type": "step",
                "id": "pdf",
                "state": "done",
                "label": "Micro revision PDF ready",
                "detail": f"{sheet_count} A4 sheet(s) · {mini_page_count} mini-pages",
                "duration_ms": render_ms,
            })
            yield _sse_event({
                "type": "pdf_ready",
                "layout_mode": layout_mode,
                "density": density,
                "sheet_count": sheet_count,
                "mini_page_count": mini_page_count,
                "render_ms": render_ms,
                "questions_count": len(inserted),
                "download_url": f"/api/papers/{paper_id}/download-pdf?layout_mode={layout_mode}",
            })
            yield _sse_event({
                "type": "done",
                "trace_id": trace_id,
                "duration_ms": total_ms,
            })

        except Exception as exc:
            update_pipeline_run(
                job_id,
                status="failed",
                extract_ms=extract_ms or None,
                generate_ms=generate_ms or None,
                render_ms=render_ms or None,
                failed_stage="stream_pipeline",
                error_message=str(exc)[:500],
            )
            logger.error("stream_pipeline_failed", paper_id=paper_id, error=str(exc))
            yield _sse_event({
                "type": "step",
                "id": active_step_id,
                "state": "error",
                "label": "Step interrupted",
                "detail": str(exc)[:200],
            })
            yield _sse_event({"type": "error", "message": str(exc)})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


class ChatStreamRequest(BaseModel):
    message: str
    history: list[ChatMessageItem] = []
    layout_mode: Optional[Literal["2x2_a4", "a6_booklet"]] = None
    density: Optional[Literal["compact", "comfort"]] = None


@router.post("/{paper_id}/chat-stream")
async def chat_stream_with_paper(
    paper_id: str,
    payload: ChatStreamRequest,
    request: Request,
):
    """Stream ChatGPT-style edits/replies and auto-regenerate the Micro PDF when answers change."""
    trace_id = getattr(request.state, "trace_id", str(uuid.uuid4()))
    user_msg = payload.message.strip()
    if not user_msg:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    supabase = get_supabase_client()
    try:
        paper_res = (
            supabase.table("papers")
            .select("*, pipeline_runs(id)")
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
        .order("order_index")
        .execute()
    )
    questions = q_res.data or []
    valid_ids = {q["id"] for q in questions}
    runs = paper.get("pipeline_runs") or []
    job_id = runs[0]["id"] if runs else None

    layout_mode = payload.layout_mode or paper.get("layout_mode") or "2x2_a4"
    density = payload.density or paper.get("density") or "compact"

    async def event_generator():
        total_start = time.perf_counter()
        active_step_id = "chat"
        try:
            yield _sse_event({
                "type": "step",
                "id": "chat",
                "state": "active",
                "label": "Reviewing instructions & revision notes",
                "detail": "Analyzing your prompt against the question paper...",
            })
            t_chat = time.perf_counter()
            chat_result = await asyncio.to_thread(
                run_paper_chat,
                message=user_msg,
                history=[m.model_dump() for m in payload.history],
                paper=paper,
                questions=questions,
                job_id=job_id,
                trace_id=trace_id,
            )

            now_iso = datetime.now(timezone.utc).isoformat()
            update_map: dict[str, str] = {}
            for upd in chat_result.updates:
                if upd.question_id in valid_ids and upd.answer_md.strip():
                    update_map[upd.question_id] = upd.answer_md.strip()

            updated_ids = list(update_map.keys())
            refreshed = [
                {**q, "answer_md": update_map[q["id"]], "updated_at": now_iso}
                if q["id"] in update_map
                else q
                for q in questions
            ]

            if update_map:
                await asyncio.to_thread(
                    lambda: supabase.table("questions").upsert(refreshed).execute()
                )

            chat_ms = round((time.perf_counter() - t_chat) * 1000)
            yield _sse_event({
                "type": "step",
                "id": "chat",
                "state": "done",
                "label": "Updated revision notes" if updated_ids else "Prepared response",
                "detail": f"Updated {len(updated_ids)} answer(s)" if updated_ids else "No PDF changes required",
                "duration_ms": chat_ms,
            })
            yield _sse_event({
                "type": "chat_reply",
                "reply": chat_result.reply,
                "updated_question_ids": updated_ids,
                "questions": refreshed,
            })

            if updated_ids:
                active_step_id = "pdf"
                layout_label = "A6 Pocket Booklet" if layout_mode == "a6_booklet" else "2×2 A4 micro PDF"
                yield _sse_event({
                    "type": "step",
                    "id": "pdf",
                    "state": "active",
                    "label": f"Rebuilding {layout_label}",
                    "detail": "Rendering updated mini-pages into print-ready sheets...",
                })
                t_render = time.perf_counter()
                pdf_bytes, sheet_count, mini_page_count = await generate_revision_pdf(
                    paper_title=paper.get("title") or "Last Revision",
                    questions=refreshed,
                    layout_mode=layout_mode,
                    density=density,
                )
                asyncio.create_task(
                    asyncio.to_thread(_store_pdf_and_previews, paper_id, layout_mode, pdf_bytes)
                )
                export_path = f"exports/{paper_id}/last-revision-{layout_mode}.pdf"
                await asyncio.gather(
                    asyncio.to_thread(
                        lambda: get_supabase_client()
                        .storage.from_(settings.SUPABASE_STORAGE_BUCKET)
                        .upload(
                            path=export_path,
                            file=pdf_bytes,
                            file_options={"content-type": "application/pdf", "upsert": "true"},
                        )
                    ),
                    asyncio.to_thread(
                        lambda: get_supabase_client()
                        .table("papers")
                        .update(
                            {
                                "output_pdf_path": export_path,
                                "layout_mode": layout_mode,
                                "density": density,
                            }
                        )
                        .eq("id", paper_id)
                        .execute()
                    ),
                )
                render_ms = round((time.perf_counter() - t_render) * 1000)
                yield _sse_event({
                    "type": "step",
                    "id": "pdf",
                    "state": "done",
                    "label": "Updated Micro PDF ready",
                    "detail": f"{sheet_count} A4 sheet(s) · {mini_page_count} mini-pages",
                    "duration_ms": render_ms,
                })
                yield _sse_event({
                    "type": "pdf_ready",
                    "layout_mode": layout_mode,
                    "density": density,
                    "sheet_count": sheet_count,
                    "mini_page_count": mini_page_count,
                    "render_ms": render_ms,
                    "questions_count": len(refreshed),
                    "download_url": f"/api/papers/{paper_id}/download-pdf?layout_mode={layout_mode}",
                })

            total_ms = round((time.perf_counter() - total_start) * 1000)
            yield _sse_event({"type": "done", "trace_id": trace_id, "duration_ms": total_ms})
        except Exception as exc:
            logger.error("chat_stream_failed", paper_id=paper_id, error=str(exc))
            yield _sse_event({
                "type": "step",
                "id": active_step_id,
                "state": "error",
                "label": "Update interrupted",
                "detail": str(exc)[:200],
            })
            yield _sse_event({"type": "error", "message": str(exc)})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )

