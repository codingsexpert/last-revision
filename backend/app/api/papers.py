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
    stream_single_answer_sync,
)
from app.services.extractor import extract_questions_with_gemini
from app.services.paper_chat import run_paper_chat
from app.services.pdf_engine import generate_revision_pdf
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
    export_path = paper.get("output_pdf_path") or f"exports/{paper_id}/last-revision-{mode}.pdf"

    try:
        pdf_bytes = supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download(export_path)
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
    """Render a crisp PNG preview of a specific A4 sheet from the exported PDF."""
    if sheet_num < 1:
        raise HTTPException(status_code=400, detail="sheet_num must be >= 1")
    supabase = get_supabase_client()
    try:
        paper_res = supabase.table("papers").select("*").eq("id", paper_id).single().execute()
        paper = paper_res.data
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Paper not found: {exc}")

    mode = layout_mode or paper.get("layout_mode") or "2x2_a4"
    export_path = f"exports/{paper_id}/last-revision-{mode}.pdf"
    try:
        pdf_bytes = supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download(export_path)
    except Exception:
        fallback_path = paper.get("output_pdf_path")
        if not fallback_path:
            raise HTTPException(status_code=404, detail="Exported PDF not found.")
        pdf_bytes = supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download(fallback_path)

    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
        if sheet_num > len(doc):
            raise HTTPException(status_code=404, detail="Sheet index out of range.")
        pix = doc[sheet_num - 1].get_pixmap(dpi=150, alpha=False)
        png_bytes = pix.tobytes("png")

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "no-store"},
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
    """Stream Extract -> Token-by-token Answer Generation -> Micro PDF Export via SSE."""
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
        try:
            # Stage 1: Extract
            update_pipeline_run(job_id, status="extracting", trace_id=trace_id)
            yield _sse_event({
                "type": "status",
                "stage": "extracting",
                "message": "Reading question paper & preserving exact numbering...",
            })
            t0 = time.perf_counter()
            file_bytes = await asyncio.to_thread(
                supabase.storage.from_(settings.SUPABASE_STORAGE_BUCKET).download,
                paper["source_file_path"],
            )
            pages = await asyncio.to_thread(
                prepare_paper_images, file_bytes, paper["source_file_type"]
            )
            extracted = await asyncio.to_thread(
                extract_questions_with_gemini,
                pages=pages,
                paper_id=paper_id,
                job_id=job_id,
                trace_id=trace_id,
            )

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
            inserted = []
            if rows_to_insert:
                q_res = supabase.table("questions").insert(rows_to_insert).execute()
                inserted = q_res.data or []

            extract_ms = round((time.perf_counter() - t0) * 1000)
            update_pipeline_run(
                job_id,
                status="extracted",
                page_count=len(pages),
                questions_extracted=len(inserted),
                extract_ms=extract_ms,
            )
            yield _sse_event({
                "type": "questions",
                "page_count": len(pages),
                "questions": inserted,
            })

            if not inserted:
                raise RuntimeError("No readable questions found in the uploaded file.")

            # Stage 2: Stream answers one-by-one in exact sequence
            update_pipeline_run(job_id, status="generating", trace_id=trace_id)
            t1 = time.perf_counter()
            loop = asyncio.get_running_loop()

            for idx, q in enumerate(inserted):
                yield _sse_event({
                    "type": "answer_start",
                    "question_id": q["id"],
                    "original_number": q["original_number"],
                    "index": idx,
                    "total": len(inserted),
                })

                queue: asyncio.Queue[tuple[str, str | Exception | None]] = asyncio.Queue()

                def _produce(question_obj: dict):
                    try:
                        for ev_kind, ev_val in stream_single_answer_sync(
                            question=question_obj,
                            subject=paper.get("subject") or "General",
                            exam_mode=paper.get("exam_mode") or "university",
                            paper_id=paper_id,
                            job_id=job_id,
                            trace_id=trace_id,
                            user_instruction=user_instruction,
                        ):
                            loop.call_soon_threadsafe(queue.put_nowait, (ev_kind, ev_val))
                        loop.call_soon_threadsafe(queue.put_nowait, ("end", None))
                    except Exception as err:
                        loop.call_soon_threadsafe(queue.put_nowait, ("error", err))

                producer_task = asyncio.create_task(asyncio.to_thread(_produce, q))
                chunks: list[str] = []
                while True:
                    kind, val = await queue.get()
                    if kind == "reset":
                        chunks.clear()
                        yield _sse_event({
                            "type": "answer_reset",
                            "question_id": q["id"],
                        })
                    elif kind == "chunk" and isinstance(val, str):
                        chunks.append(val)
                        yield _sse_event({
                            "type": "answer_delta",
                            "question_id": q["id"],
                            "delta": val,
                        })
                    elif kind == "error":
                        await producer_task
                        raise val if isinstance(val, Exception) else RuntimeError(str(val))
                    elif kind == "end":
                        break
                await producer_task

                full_md = "".join(chunks).strip()
                supabase.table("questions").update({"answer_md": full_md}).eq("id", q["id"]).execute()
                q["answer_md"] = full_md
                yield _sse_event({
                    "type": "answer_done",
                    "question_id": q["id"],
                    "answer_md": full_md,
                })

            generate_ms = round((time.perf_counter() - t1) * 1000)
            update_pipeline_run(job_id, status="generated", generate_ms=generate_ms)

            # Stage 3: Micro PDF Rendering
            update_pipeline_run(job_id, status="rendering", trace_id=trace_id)
            yield _sse_event({
                "type": "status",
                "stage": "rendering",
                "message": "Packing answers into 2×2 A4 micro-pages PDF...",
            })
            t2 = time.perf_counter()
            pdf_bytes, sheet_count, mini_page_count = await generate_revision_pdf(
                paper_title=paper.get("title") or "Last Revision",
                questions=inserted,
                layout_mode=layout_mode,
                density=density,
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
                "type": "pdf_ready",
                "layout_mode": layout_mode,
                "density": density,
                "sheet_count": sheet_count,
                "mini_page_count": mini_page_count,
                "render_ms": render_ms,
                "download_url": f"/api/papers/{paper_id}/download-pdf?layout_mode={layout_mode}",
            })
            yield _sse_event({"type": "done", "trace_id": trace_id})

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
        try:
            yield _sse_event({
                "type": "status",
                "stage": "chatting",
                "message": "Thinking & updating your revision notes...",
            })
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

            refreshed_res = (
                supabase.table("questions")
                .select("*")
                .eq("paper_id", paper_id)
                .order("order_index")
                .execute()
            )
            refreshed = refreshed_res.data or []

            yield _sse_event({
                "type": "chat_reply",
                "reply": chat_result.reply,
                "updated_question_ids": updated_ids,
                "questions": refreshed,
            })

            if updated_ids:
                yield _sse_event({
                    "type": "status",
                    "stage": "rendering",
                    "message": "Updating 2×2 A4 micro-pages PDF...",
                })
                pdf_bytes, sheet_count, mini_page_count = await generate_revision_pdf(
                    paper_title=paper.get("title") or "Last Revision",
                    questions=refreshed,
                    layout_mode=layout_mode,
                    density=density,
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

                yield _sse_event({
                    "type": "pdf_ready",
                    "layout_mode": layout_mode,
                    "density": density,
                    "sheet_count": sheet_count,
                    "mini_page_count": mini_page_count,
                    "download_url": f"/api/papers/{paper_id}/download-pdf?layout_mode={layout_mode}",
                })

            yield _sse_event({"type": "done", "trace_id": trace_id})
        except Exception as exc:
            logger.error("chat_stream_failed", paper_id=paper_id, error=str(exc))
            yield _sse_event({"type": "error", "message": str(exc)})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )

