import json
import time
from typing import Optional
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.core.config import get_candidate_models, get_gemini_client, settings
from app.core.logging import get_logger
from app.services.telemetry import log_ai_call

logger = get_logger("extractor")

PROMPT_VERSION = "extract_v2"

EXTRACTION_SYSTEM_PROMPT = """You are an expert exam question-paper parser.
Your job is to extract EVERY readable question from the provided question paper in the EXACT order they appear.

CRITICAL RULES:
1. Preserve the EXACT original sequence and EXACT original numbering as printed on the paper (e.g. "1. (a)", "1. (b)", "Q.2 (i)", "3(a)", etc.). NEVER renumber questions.
2. Capture the section/part heading if present (e.g. "Section A", "Part II", "Group B"), otherwise null.
3. Extract marks as an integer if printed next to the question or section (e.g. [5], (10 Marks), 2M -> 2), otherwise null.
4. Set is_or_choice = true if the question is an "OR" / alternative option for the preceding question.
5. Capture the complete question_text accurately, including EVERY given numeric value, bit width, cache/memory parameter, sub-prompt, code snippet, and formula — never omit constraints needed to solve the question.
   - For Boolean algebra, preserve overlines/complements carefully using $\\overline{...}$ or (...)' — NEVER confuse a Boolean overline bar with division (`/`).
6. Identify the exact subject / course name (and course code if visible in title or headers, e.g. "Computer Organization & Assembly Language (MCS-202)") in `detected_subject`.
7. Do NOT generate answers here — only extract the questions faithfully."""


class ExtractedQuestion(BaseModel):
    section: Optional[str] = Field(
        default=None,
        description="Section or Part heading if printed, e.g. 'Section A' or null.",
    )
    original_number: str = Field(
        description="Exact printed question number, e.g. '1. (a)', '2. (b)', 'Q.3(i)'."
    )
    marks: Optional[int] = Field(
        default=None,
        description="Marks allocated to this question if printed, otherwise null.",
    )
    is_or_choice: bool = Field(
        default=False,
        description="True if this question is an OR alternative to the previous question.",
    )
    question_text: str = Field(
        description="Complete question text exactly as printed."
    )


class ExtractedPaperSchema(BaseModel):
    detected_subject: Optional[str] = Field(
        default=None,
        description="Exact course/subject inferred from paper title, course code, and question topics.",
    )
    questions: list[ExtractedQuestion]


def extract_paper_with_gemini(
    *,
    pages: list[tuple[bytes, str]],
    paper_id: str,
    job_id: Optional[str],
    trace_id: str,
    extracted_text: Optional[str] = None,
    paper_title: str = "",
    max_retries: int = 3,
) -> ExtractedPaperSchema:
    """Send digital PDF text or page images to Gemini and return detected subject + structured questions."""
    client = get_gemini_client(18_000)
    primary_model = settings.GEMINI_EXTRACT_MODEL
    candidate_models = get_candidate_models(primary_model)
    attempts = max(max_retries, len(candidate_models))

    title_hint = f"Document Filename/Title: {paper_title}\n\n" if paper_title else ""
    if extracted_text and extracted_text.strip():
        contents: list = [
            f"{title_hint}Extract all questions and detected_subject from this exam question paper text in exact printed order and numbering.\n\n"
            f"--- QUESTION PAPER TEXT ---\n{extracted_text.strip()}"
        ]
    else:
        contents = [
            types.Part.from_bytes(data=img_bytes, mime_type=mime_type)
            for img_bytes, mime_type in pages
        ]
        contents.append(
            f"{title_hint}Extract all questions and detected_subject from these question paper pages in exact printed order and numbering."
        )

    last_error: Optional[Exception] = None
    for attempt in range(attempts):
        model_name = candidate_models[min(attempt, len(candidate_models) - 1)]
        start = time.perf_counter()
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=EXTRACTION_SYSTEM_PROMPT,
                    response_mime_type="application/json",
                    response_schema=ExtractedPaperSchema,
                    temperature=0.0,
                    thinking_config=types.ThinkingConfig(thinking_budget=1024),
                ),
            )
            latency_ms = round((time.perf_counter() - start) * 1000)

            usage = getattr(response, "usage_metadata", None)
            input_tokens = getattr(usage, "prompt_token_count", 0) or 0
            output_tokens = getattr(usage, "candidates_token_count", 0) or 0

            log_ai_call(
                job_id=job_id,
                paper_id=paper_id,
                trace_id=trace_id,
                stage="extract",
                model_name=model_name,
                prompt_version=PROMPT_VERSION,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                latency_ms=latency_ms,
                retry_count=attempt,
                http_status=200,
            )

            return ExtractedPaperSchema.model_validate(json.loads(response.text))

        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000)
            last_error = exc
            err_str = str(exc)
            status_code = 429 if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str else 500

            log_ai_call(
                job_id=job_id,
                paper_id=paper_id,
                trace_id=trace_id,
                stage="extract",
                model_name=model_name,
                prompt_version=PROMPT_VERSION,
                input_tokens=0,
                output_tokens=0,
                latency_ms=latency_ms,
                retry_count=attempt,
                http_status=status_code,
                error_message=err_str[:500],
            )

            if attempt > 0 and attempt < attempts - 1:
                time.sleep(0.35)

    raise RuntimeError(f"Gemini extraction failed after {attempts} attempts: {last_error}")


def extract_questions_with_gemini(
    *,
    pages: list[tuple[bytes, str]],
    paper_id: str,
    job_id: Optional[str],
    trace_id: str,
    extracted_text: Optional[str] = None,
    max_retries: int = 3,
) -> list[ExtractedQuestion]:
    """Backward-compatible helper returning only the extracted question list."""
    return extract_paper_with_gemini(
        pages=pages,
        paper_id=paper_id,
        job_id=job_id,
        trace_id=trace_id,
        extracted_text=extracted_text,
        max_retries=max_retries,
    ).questions
