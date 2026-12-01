import asyncio
import html
import re
from typing import Literal, Optional
import markdown
import pymupdf
from playwright.async_api import Browser, Playwright, async_playwright

from app.core.logging import get_logger

logger = get_logger("pdf_engine")

_pw_lock: Optional[asyncio.Lock] = None
_pw_instance: Optional[Playwright] = None
_pw_browser: Optional[Browser] = None


def _get_pw_lock() -> asyncio.Lock:
    global _pw_lock
    if _pw_lock is None:
        _pw_lock = asyncio.Lock()
    return _pw_lock


async def _get_warm_browser() -> Browser:
    """Return a warm singleton Chromium browser so PDF rendering skips cold launch latency."""
    global _pw_instance, _pw_browser
    async with _get_pw_lock():
        if _pw_browser is not None and _pw_browser.is_connected():
            return _pw_browser
        if _pw_instance is None:
            _pw_instance = await async_playwright().start()
        _pw_browser = await _pw_instance.chromium.launch(
            args=["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox"]
        )
        return _pw_browser


async def warm_pdf_engine() -> None:
    """Pre-launch the singleton Chromium browser in background at startup."""
    try:
        await _get_warm_browser()
        logger.info("pdf_engine_warmed")
    except Exception as exc:
        logger.warning("pdf_engine_warmup_failed", error=str(exc))


async def shutdown_pdf_engine() -> None:
    """Cleanly close the singleton Chromium browser and Playwright driver."""
    global _pw_instance, _pw_browser
    if _pw_browser is not None:
        try:
            await _pw_browser.close()
        except Exception:
            pass
        _pw_browser = None
    if _pw_instance is not None:
        try:
            await _pw_instance.stop()
        except Exception:
            pass
        _pw_instance = None

# Logical A4 page CSS designed to match crisp 4-up revision sheets when scaled 50% into 2x2 A4.
# At 50% scale: 14pt logical font -> 7pt physical print (razor sharp and super readable).
LOGICAL_A4_CSS = """
@page {
  size: A4 portrait;
  margin: 12mm 13mm 12mm 13mm;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  padding: 0;
  font-family: Arial, "Helvetica Neue", Helvetica, -apple-system, sans-serif;
  color: #111111;
  background: #ffffff;
}
body.density-compact {
  font-size: 13.5pt;
  line-height: 1.38;
}
body.density-comfort {
  font-size: 15pt;
  line-height: 1.44;
}
.qa-block {
  margin-bottom: 14pt;
}
.qa-header {
  font-weight: 700;
  font-size: 1.06em;
  color: #000000;
  margin-bottom: 4pt;
  break-after: avoid;
  page-break-after: avoid;
}
.qa-marks {
  font-weight: 500;
  color: #555555;
  font-size: 0.85em;
  margin-left: 4pt;
}
.qa-or {
  display: inline-block;
  border: 0.8pt solid #b45309;
  color: #92400e;
  font-size: 0.78em;
  font-weight: 700;
  padding: 0 4pt;
  border-radius: 3pt;
  margin-left: 5pt;
}
.qa-body p {
  margin: 3.5pt 0;
}
.qa-body p:first-child {
  margin-top: 0;
}
.qa-body ul {
  list-style-type: disc;
  margin: 4pt 0 5pt 0;
  padding-left: 16pt;
}
.qa-body ol {
  list-style-type: decimal;
  margin: 4pt 0 5pt 0;
  padding-left: 16pt;
}
.qa-body li {
  margin: 2.5pt 0;
}
.qa-body strong {
  color: #000000;
  font-weight: 700;
}
.qa-body pre {
  background: transparent;
  border-left: 1.5pt solid #d1d5db;
  padding: 2pt 0 2pt 10pt;
  margin: 5pt 0;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 0.88em;
  line-height: 1.32;
  white-space: pre-wrap;
  word-break: break-word;
  break-inside: avoid;
  page-break-inside: avoid;
}
.qa-body code {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 0.90em;
}
.qa-body table {
  width: 100%;
  border-collapse: collapse;
  margin: 5pt 0;
  font-size: 0.90em;
  break-inside: avoid;
}
.qa-body th, .qa-body td {
  border: 0.6pt solid #9ca3af;
  padding: 3pt 5pt;
  text-align: left;
}
"""


def _normalize_markdown_lists(md_text: str) -> str:
    """Ensure a blank line precedes bullet/numbered lists so Python-Markdown parses them as <ul>/<ol>."""
    lines = md_text.splitlines()
    out: list[str] = []
    list_pat = re.compile(r"^\s*(?:[-*+]|\d+\.)\s+")
    for i, line in enumerate(lines):
        if i > 0 and list_pat.match(line):
            prev = lines[i - 1]
            if prev.strip() and not list_pat.match(prev):
                out.append("")
        out.append(line)
    return "\n".join(out)


def _render_qa_html(q: dict) -> str:
    """Convert a single question + answer_md into clean exam-style HTML."""
    num = html.escape(str(q.get("original_number") or ""))
    marks = q.get("marks")
    marks_html = f'<span class="qa-marks">[{marks}M]</span>' if marks is not None else ""
    or_html = '<span class="qa-or">OR</span>' if q.get("is_or_choice") else ""

    answer_md = _normalize_markdown_lists(q.get("answer_md") or "")
    body_html = markdown.markdown(
        answer_md,
        extensions=["fenced_code", "tables", "nl2br"],
    )

    return (
        f'<div class="qa-block">'
        f'  <div class="qa-header">{num}{marks_html}{or_html}</div>'
        f'  <div class="qa-body">{body_html}</div>'
        f'</div>'
    )


def _booklet_order(total_pages: int) -> list[int | None]:
    """
    Compute 4-up page indices (0-based, or None for blank) for A6 pocket booklet imposition.
    Produces 4-up A4 sheets where double-sided printing, horizontal cut, and fold yield 1..N.
    """
    if total_pages == 0:
        return []
    padded = total_pages
    while padded % 4 != 0:
        padded += 1

    order: list[int | None] = []
    left = 0
    right = padded - 1
    front = True
    while left < right:
        p_left: int | None = left if left < total_pages else None
        p_right: int | None = right if right < total_pages else None
        if front:
            order.extend([p_right, p_left])
        else:
            order.extend([p_left, p_right])
        left += 1
        right -= 1
        front = not front

    while len(order) % 4 != 0:
        order.append(None)
    return order


def _impose_vector_4up(
    logical_pdf_bytes: bytes,
    layout_mode: Literal["2x2_a4", "a6_booklet"],
) -> tuple[bytes, int, int]:
    """
    Impose logical A4 vector pages 4-up onto physical A4 sheets (2x2 grid).
    Preserves crisp vector text and draws faint dashed cut-guides between quadrants.
    """
    src_doc = pymupdf.open(stream=logical_pdf_bytes, filetype="pdf")
    total_pages = len(src_doc)
    out_doc = pymupdf.open()

    a4_w, a4_h = pymupdf.paper_size("a4")  # 595 x 842 pt
    half_w = a4_w / 2.0
    half_h = a4_h / 2.0

    # Top-left, Top-right, Bottom-left, Bottom-right
    quadrants = [
        pymupdf.Rect(0, 0, half_w, half_h),
        pymupdf.Rect(half_w, 0, a4_w, half_h),
        pymupdf.Rect(0, half_h, half_w, a4_h),
        pymupdf.Rect(half_w, half_h, a4_w, a4_h),
    ]

    if layout_mode == "a6_booklet":
        indices = _booklet_order(total_pages)
    else:
        indices: list[int | None] = list(range(total_pages))
        while len(indices) % 4 != 0:
            indices.append(None)

    sheet_count = len(indices) // 4
    for s_idx in range(sheet_count):
        sheet_page = out_doc.new_page(width=a4_w, height=a4_h)
        chunk = indices[s_idx * 4 : (s_idx + 1) * 4]

        for q_idx, src_page_idx in enumerate(chunk):
            if src_page_idx is None:
                continue
            target_rect = quadrants[q_idx]
            sheet_page.show_pdf_page(target_rect, src_doc, src_page_idx)
            # Subtle micro page number in bottom-right of each quadrant
            sheet_page.insert_text(
                pymupdf.Point(target_rect.x1 - 24, target_rect.y1 - 8),
                f"{src_page_idx + 1}",
                fontsize=6.5,
                color=(0.55, 0.58, 0.63),
            )

        # Faint dashed cut-lines dividing the 2x2 quadrants
        shape = sheet_page.new_shape()
        shape.draw_line(pymupdf.Point(half_w, 0), pymupdf.Point(half_w, a4_h))
        shape.draw_line(pymupdf.Point(0, half_h), pymupdf.Point(a4_w, half_h))
        shape.finish(color=(0.82, 0.84, 0.88), width=0.4, dashes="[3 3] 0")
        shape.commit()

    out_bytes = out_doc.tobytes(garbage=4, deflate=True)
    src_doc.close()
    out_doc.close()
    return out_bytes, sheet_count, total_pages


async def generate_revision_pdf(
    *,
    paper_title: str,
    questions: list[dict],
    layout_mode: Literal["2x2_a4", "a6_booklet"] = "2x2_a4",
    density: Literal["compact", "comfort"] = "compact",
) -> tuple[bytes, int, int]:
    """
    Render continuous exam-formatted logical A4 pages via Playwright Chromium,
    then impose 4-up onto physical A4 sheets in 2x2 or A6 Pocket Booklet order.
    Returns: (pdf_bytes, sheet_count, mini_page_count)
    """
    answered = [q for q in questions if q.get("is_selected", True) and q.get("answer_md")]
    if not answered:
        raise ValueError("No answered questions available to export.")

    blocks_html = "".join(_render_qa_html(q) for q in answered)
    density_cls = f"density-{density}"
    safe_title = html.escape(paper_title[:60])

    logical_html = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>{safe_title}</title>
  <style>{LOGICAL_A4_CSS}</style>
</head>
<body class="{density_cls}">
  {blocks_html}
</body>
</html>"""

    browser = await _get_warm_browser()
    context = await browser.new_context()
    try:
        page = await context.new_page()
        await page.set_content(logical_html, wait_until="domcontentloaded")
        logical_pdf_bytes = await page.pdf(
            format="A4",
            print_background=True,
            prefer_css_page_size=True,
        )
    finally:
        await context.close()

    pdf_bytes, sheet_count, total_pages = _impose_vector_4up(
        logical_pdf_bytes, layout_mode
    )

    logger.info(
        "pdf_generated",
        layout_mode=layout_mode,
        density=density,
        mini_pages=total_pages,
        sheets=sheet_count,
        pdf_bytes=len(pdf_bytes),
    )
    return pdf_bytes, sheet_count, total_pages
