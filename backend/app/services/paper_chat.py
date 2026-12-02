import json
import time
from typing import Optional
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.core.config import get_candidate_models, get_gemini_client, settings
from app.core.logging import get_logger
from app.services.telemetry import log_ai_call

logger = get_logger("paper_chat")

PROMPT_VERSION = "chat_v2"

CHAT_SYSTEM_PROMPT = """You are Last Revision's AI Study Assistant (ChatGPT-style) helping a student revise and customize their exam question paper and answers.

LANGUAGE RULE (CRITICAL):
- Default to clear, natural **English**.
- If the user writes in Hinglish OR explicitly asks for Hinglish (e.g., "hinglish me bna de", "in hinglish", "easy hindi-english"), respond in natural, easy-to-read **Hinglish** (Roman Hindi + English technical terms) AND write any updated `answer_md` in Hinglish too!

ACCURACY & ANSWER FORMAT RULES:
- Verify all math, binary/2's complement conversions, Boolean identities (no real-number division), and CPU instruction mnemonics (no RISC `LOAD`/`STORE` labeled as x86) silently before returning updated answers.
- You are given the paper's questions (each with `id`, `original_number`, `marks`, `question_text`, and current `answer_md`) plus recent chat history.
- If the user asks to modify, shorten, expand, simplify, translate to Hinglish, add examples/diagrams, or rewrite one or more answers (or "all" answers), include those updated answers in `updates` with exact matching `question_id` and complete `answer_md`.
- Keep every updated `answer_md` crisp and formatted for 2x2 A4 / A6 revision sheets: start with a **bold topic title**, use bullet points with **bold lead-in keywords**, use compact tables for comparisons, NEVER output `mermaid` blocks (use crisp 1-line Unicode arrow flows like `CPU -> DMAC -> RAM` instead), use backticks for code/registers/opcodes, use `$...$` only for real equations/bases, and NEVER include chat filler like "Wait..." or "Sure!" inside `answer_md`.
- Keep `reply` concise (1-3 short sentences summarizing what you updated or answering a brief doubt), because full answers are packed directly into the downloadable Micro PDF rather than printed in chat.
- If the user is only asking a doubt or question (no edit requested), return `updates: []` and answer clearly in `reply`."""


class QuestionAnswerUpdate(BaseModel):
    question_id: str = Field(description="Exact UUID of the question being updated.")
    answer_md: str = Field(description="Complete updated markdown answer.")


class PaperChatSchema(BaseModel):
    reply: str = Field(description="Helpful conversational reply to the user.")
    updates: list[QuestionAnswerUpdate] = Field(
        default_factory=list,
        description="List of question answer updates to apply in the database.",
    )


def run_paper_chat(
    *,
    message: str,
    history: list[dict],
    paper: dict,
    questions: list[dict],
    job_id: Optional[str],
    trace_id: str,
    max_retries: int = 3,
) -> PaperChatSchema:
    """Process a conversational user instruction and optionally return updated answers."""
    client = get_gemini_client(15_000)
    primary_model = settings.GEMINI_ANSWER_MODEL
    candidate_models = get_candidate_models(primary_model)
    attempts = max(max_retries, len(candidate_models))

    paper_context = [
        {
            "question_id": q["id"],
            "original_number": q.get("original_number"),
            "marks": q.get("marks"),
            "is_selected": q.get("is_selected", True),
            "question_text": q.get("question_text"),
            "answer_md": q.get("answer_md") or "",
        }
        for q in questions
    ]

    recent_history = history[-8:] if history else []
    prompt_payload = {
        "paper_title": paper.get("title"),
        "subject": paper.get("subject"),
        "exam_mode": paper.get("exam_mode"),
        "questions": paper_context,
        "recent_chat": recent_history,
        "user_message": message,
    }

    last_error: Optional[Exception] = None
    for attempt in range(attempts):
        model_name = candidate_models[min(attempt, len(candidate_models) - 1)]
        start = time.perf_counter()
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=json.dumps(prompt_payload, ensure_ascii=False),
                config=types.GenerateContentConfig(
                    system_instruction=CHAT_SYSTEM_PROMPT,
                    response_mime_type="application/json",
                    response_schema=PaperChatSchema,
                    temperature=0.15,
                    thinking_config=types.ThinkingConfig(thinking_budget=1024),
                ),
            )
            latency_ms = round((time.perf_counter() - start) * 1000)

            usage = getattr(response, "usage_metadata", None)
            input_tokens = getattr(usage, "prompt_token_count", 0) or 0
            output_tokens = getattr(usage, "candidates_token_count", 0) or 0

            log_ai_call(
                job_id=job_id,
                paper_id=paper["id"],
                trace_id=trace_id,
                stage="chat",
                model_name=model_name,
                prompt_version=PROMPT_VERSION,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                latency_ms=latency_ms,
                retry_count=attempt,
                http_status=200,
            )

            return PaperChatSchema.model_validate(json.loads(response.text))

        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000)
            last_error = exc
            err_str = str(exc)
            status_code = 429 if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str else 500

            log_ai_call(
                job_id=job_id,
                paper_id=paper["id"],
                trace_id=trace_id,
                stage="chat",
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

    raise RuntimeError(f"Paper chat failed after {attempts} attempts: {last_error}")
