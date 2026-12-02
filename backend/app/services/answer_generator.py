import asyncio
import time
from typing import Literal, Optional
from google import genai
from google.genai import types

from app.core.config import get_candidate_models, get_gemini_client, settings
from app.core.logging import get_logger
from app.services.telemetry import log_ai_call

logger = get_logger("answer_generator")

PROMPT_VERSION = "answer_v1"

ANSWER_SYSTEM_PROMPT = """You are an expert academic tutor creating high-yield, exam-oriented revision notes for compact 2×2 A4 print sheets.

STRICT FORMATTING & ACCURACY RULES:
1. Start directly with a concise **bold topic title** on line 1 (do NOT repeat the question number, and keep line 1 clean without broken markup).
2. Use concise bullet points with **bold lead-in keywords** (e.g., "- **Mechanism:** ...") and highlight key scoring terms in **bold**.
3. Prefer compact **Markdown tables** (`| ... |`) whenever comparing 2+ concepts, levels, or modes (e.g., Latch vs Flip-Flop, RAID levels, .COM vs .EXE).
4. **NO Mermaid syntax (` ```mermaid `, `graph TD`, `flowchart`)**: For architecture or control flows, write crisp 1-line Unicode arrow chains inside a bullet or compact code block (e.g., `CPU ─[Setup]→ DMAC ─[Bus Req/Grant]→ Memory`).
5. **Clean Math & Code**:
   - Use LaTeX (`$...$` inline or `$$...$$` display) ONLY for genuine mathematical equations, Boolean overlines (`\\overline{A}`), fractions, exponents, and numeric bases (e.g., `$+23456_{10}$`, `$\\overline{A' + B}$`).
   - NEVER wrap CPU registers, opcodes, flags, or plain digits in `$...$`; use inline code backticks (e.g., `` `AX` ``, `` `CLC` ``, `` `MOV AX, BX` ``) or plain digits (`0`, `1`).
   - Put assembly or multi-line code inside proper fenced blocks (```` ```x86asm ````, ```` ```c ````, ```` ```python ````).
6. **Zero Chat Filler & Verified Math**: Verify every numeric conversion or Boolean simplification silently first. NEVER include conversational text or self-corrections like "Wait...", "Actually...", "Let's check", or "Sure!".
7. **Syllabus Context Discipline**: Strictly interpret ambiguous terms/acronyms (e.g., `COM`, `DMA`, `Page`, `Bus`) according to the given Subject and Paper Topics (e.g., in Computer Organization / 8086 Assembly, "COM program" means the 64 KB single-segment DOS `.COM` executable format with `ORG 100h`, NOT Microsoft Component Object Model).
8. Stay strictly within the word budget for the allocated marks."""


def build_marks_instruction(marks: Optional[int], exam_mode: str, subject: str) -> str:
    """Return depth and length guidance tailored to question marks."""
    if marks is not None and marks <= 3:
        depth = (
            f"Allocated Marks: {marks}. Keep it ultra-concise (45-85 words): "
            "1-line definition + 2-3 crisp bullet points."
        )
    elif marks is not None and marks <= 6:
        depth = (
            f"Allocated Marks: {marks}. Medium exam answer (100-165 words): "
            "Brief definition/intro + 4-5 structured bullet points with bold lead-ins + 1 short example or code snippet if relevant."
        )
    elif marks is not None:
        depth = (
            f"Allocated Marks: {marks}. Detailed exam answer (180-270 words): "
            "Short intro + clear subheadings + structured points with bold keywords + code/formula/mermaid diagram if applicable + 1-line conclusion."
        )
    else:
        depth = (
            "Marks not specified. Write a balanced, compact exam answer (95-150 words) "
            "with a bold title, structured bullet points, and a short example if helpful."
        )

    return f"Subject: {subject} | Exam Mode: {exam_mode}\n{depth}"


def _generate_single_sync(
    *,
    question: dict,
    subject: str,
    exam_mode: str,
    paper_id: str,
    job_id: Optional[str],
    trace_id: str,
    stage: str = "answer",
    action: Literal["generate", "regenerate", "shorten", "simplify"] = "generate",
    user_instruction: str = "",
    paper_context: str = "",
    max_retries: int = 3,
) -> str:
    """Synchronous Gemini call with warm connection pooling, fast timeout, and model fallback."""
    client = get_gemini_client(14_000)
    primary_model = settings.GEMINI_ANSWER_MODEL
    candidate_models = get_candidate_models(primary_model)
    attempts = max(max_retries, len(candidate_models))

    marks_guide = build_marks_instruction(question.get("marks"), exam_mode, subject)
    context_block = f"Paper Syllabus Context: {paper_context}\n" if paper_context.strip() else ""
    extra_instruction = ""
    if user_instruction.strip():
        extra_instruction += (
            f"\nAdditional User Instruction (follow strictly, including language such as Hinglish if requested):\n"
            f"{user_instruction.strip()}\n"
        )
    if action == "shorten":
        extra_instruction += (
            f"\nRewrite and condense the existing answer below by ~40% while keeping all scoring keywords:\n"
            f"{question.get('answer_md') or ''}"
        )
    elif action == "simplify":
        extra_instruction += (
            f"\nRewrite the existing answer in simpler, easy-to-memorize language with clear bullets:\n"
            f"{question.get('answer_md') or ''}"
        )

    user_prompt = (
        f"{marks_guide}\n{context_block}\n"
        f"Question ({question.get('original_number', '')}):\n"
        f"{question.get('question_text', '')}"
        f"{extra_instruction}"
    )

    last_error: Optional[Exception] = None
    for attempt in range(attempts):
        model_name = candidate_models[min(attempt, len(candidate_models) - 1)]
        start = time.perf_counter()
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=user_prompt,
                config=types.GenerateContentConfig(
                    system_instruction=ANSWER_SYSTEM_PROMPT,
                    temperature=0.3,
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
                stage=stage,
                model_name=model_name,
                prompt_version=PROMPT_VERSION,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                latency_ms=latency_ms,
                retry_count=attempt,
                http_status=200,
            )
            return (response.text or "").strip()

        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000)
            last_error = exc
            err_str = str(exc)
            status_code = 429 if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str else 500

            log_ai_call(
                job_id=job_id,
                paper_id=paper_id,
                trace_id=trace_id,
                stage=stage,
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

    raise RuntimeError(f"Answer generation failed for {question.get('id')}: {last_error}")


def stream_single_answer_sync(
    *,
    question: dict,
    subject: str,
    exam_mode: str,
    paper_id: str,
    job_id: Optional[str],
    trace_id: str,
    user_instruction: str = "",
):
    """
    Yield text chunks from Gemini streaming API with automatic model fallback,
    and log telemetry once finished.
    """
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not configured.")

    client = genai.Client(
        api_key=settings.GEMINI_API_KEY,
        http_options=types.HttpOptions(timeout=30_000),
    )
    primary_model = settings.GEMINI_ANSWER_MODEL
    candidate_models = get_candidate_models(primary_model)

    marks_guide = build_marks_instruction(question.get("marks"), exam_mode, subject)
    custom_note = (
        f"\nAdditional User Instruction (follow strictly, including language such as Hinglish if requested):\n{user_instruction}\n"
        if user_instruction.strip()
        else ""
    )
    user_prompt = (
        f"{marks_guide}{custom_note}\n\n"
        f"Question ({question.get('original_number', '')}):\n"
        f"{question.get('question_text', '')}"
    )

    last_error: Optional[Exception] = None
    for attempt, model_name in enumerate(candidate_models):
        start = time.perf_counter()
        full_chunks: list[str] = []
        input_tokens = 0
        output_tokens = 0
        try:
            stream = client.models.generate_content_stream(
                model=model_name,
                contents=user_prompt,
                config=types.GenerateContentConfig(
                    system_instruction=ANSWER_SYSTEM_PROMPT,
                    temperature=0.3,
                ),
            )
            for chunk in stream:
                usage = getattr(chunk, "usage_metadata", None)
                if usage:
                    input_tokens = getattr(usage, "prompt_token_count", input_tokens) or input_tokens
                    output_tokens = getattr(usage, "candidates_token_count", output_tokens) or output_tokens
                text = getattr(chunk, "text", None)
                if text:
                    full_chunks.append(text)
                    yield ("chunk", text)

            latency_ms = round((time.perf_counter() - start) * 1000)
            log_ai_call(
                job_id=job_id,
                paper_id=paper_id,
                trace_id=trace_id,
                stage="answer",
                model_name=model_name,
                prompt_version=PROMPT_VERSION,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                latency_ms=latency_ms,
                retry_count=attempt,
                http_status=200,
            )
            return
        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000)
            last_error = exc
            err_str = str(exc)
            status_code = 429 if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str else 500
            log_ai_call(
                job_id=job_id,
                paper_id=paper_id,
                trace_id=trace_id,
                stage="answer",
                model_name=model_name,
                prompt_version=PROMPT_VERSION,
                input_tokens=0,
                output_tokens=0,
                latency_ms=latency_ms,
                retry_count=attempt,
                http_status=status_code,
                error_message=err_str[:500],
            )
            if attempt < len(candidate_models) - 1:
                if full_chunks:
                    yield ("reset", "")
                time.sleep(min(2 ** attempt, 3))

    raise RuntimeError(f"Streaming answer generation failed for {question.get('id')}: {last_error}")


async def generate_answers_batch(
    *,
    questions: list[dict],
    subject: str,
    exam_mode: str,
    paper_id: str,
    job_id: Optional[str],
    trace_id: str,
    user_instruction: str = "",
    paper_context: str = "",
    max_concurrency: int = 8,
) -> list[tuple[str, str]]:
    """Generate answers for selected questions in parallel for fast response."""
    semaphore = asyncio.Semaphore(max_concurrency)

    async def _worker(q: dict) -> tuple[str, str]:
        async with semaphore:
            answer_md = await asyncio.to_thread(
                _generate_single_sync,
                question=q,
                subject=subject,
                exam_mode=exam_mode,
                paper_id=paper_id,
                job_id=job_id,
                trace_id=trace_id,
                stage="answer",
                action="generate",
                user_instruction=user_instruction,
                paper_context=paper_context,
            )
            return q["id"], answer_md

    return await asyncio.gather(*[_worker(q) for q in questions])


async def generate_answers_with_progress(
    *,
    questions: list[dict],
    subject: str,
    exam_mode: str,
    paper_id: str,
    job_id: Optional[str],
    trace_id: str,
    user_instruction: str = "",
    paper_context: str = "",
    max_concurrency: int = 8,
):
    """Async generator yielding (question_id, original_number, answer_md) as parallel tasks finish."""
    semaphore = asyncio.Semaphore(max_concurrency)

    async def _worker(q: dict) -> tuple[str, str, str]:
        async with semaphore:
            answer_md = await asyncio.to_thread(
                _generate_single_sync,
                question=q,
                subject=subject,
                exam_mode=exam_mode,
                paper_id=paper_id,
                job_id=job_id,
                trace_id=trace_id,
                stage="answer",
                action="generate",
                user_instruction=user_instruction,
                paper_context=paper_context,
            )
            return q["id"], str(q.get("original_number") or ""), answer_md

    tasks = [asyncio.create_task(_worker(q)) for q in questions]
    for fut in asyncio.as_completed(tasks):
        yield await fut


async def regenerate_question_answer(
    *,
    question: dict,
    subject: str,
    exam_mode: str,
    paper_id: str,
    job_id: Optional[str],
    trace_id: str,
    action: Literal["regenerate", "shorten", "simplify"] = "regenerate",
) -> str:
    """Regenerate, shorten, or simplify a single question's answer."""
    return await asyncio.to_thread(
        _generate_single_sync,
        question=question,
        subject=subject,
        exam_mode=exam_mode,
        paper_id=paper_id,
        job_id=job_id,
        trace_id=trace_id,
        stage="regenerate",
        action=action,
    )
