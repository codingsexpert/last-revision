import html
from typing import Literal
import markdown
from playwright.async_api import async_playwright

from app.core.logging import get_logger

logger = get_logger("pdf_engine")

# A4 = 210mm x 297mm -> each quadrant = 105mm x 148.5mm.
# Inner printable content height per mini-page (excluding padding & footer): ~460px at 96 DPI.
MINI_PAGE_MAX_HEIGHT_PX = {
    "compact": 465,
    "comfort": 450,
}

BASE_CSS = """
@page {
  size: A4 portrait;
  margin: 0;
}
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  padding: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #111827;
  background: #ffffff;
}
.sheet {
  width: 210mm;
  height: 297mm;
  display: grid;
  grid-template-columns: 105mm 105mm;
  grid-template-rows: 148.5mm 148.5mm;
  page-break-after: always;
  break-after: page;
}
.sheet:last-child {
  page-break-after: auto;
  break-after: auto;
}
.mini-page {
  width: 105mm;
  height: 148.5mm;
  padding: 5mm 5.5mm 4mm 5.5mm;
  border-right: 0.4pt dashed #cbd5e1;
  border-bottom: 0.4pt dashed #cbd5e1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  overflow: hidden;
}
.mini-page:nth-child(2n) {
  border-right: none;
}
.mini-page:nth-child(3),
.mini-page:nth-child(4) {
  border-bottom: none;
}
.mini-content {
  flex: 1;
  overflow: hidden;
}
.mini-footer {
  margin-top: 2mm;
  padding-top: 1mm;
  border-top: 0.3pt solid #e2e8f0;
  display: flex;
  justify-content: space-between;
  font-size: 6.5pt;
  color: #64748b;
}
.qa-block {
  margin-bottom: 6px;
  break-inside: avoid;
}
.qa-header {
  font-weight: 700;
  color: #0f172a;
  margin-bottom: 2px;
  break-after: avoid;
}
.qa-marks {
  font-weight: 500;
  color: #475569;
  font-size: 0.85em;
}
.qa-or {
  display: inline-block;
  background: #fef3c7;
  color: #92400e;
  font-size: 0.78em;
  font-weight: 700;
  padding: 0 3px;
  border-radius: 2px;
  margin-left: 3px;
}
.qa-body p {
  margin: 2px 0;
}
.qa-body ul, .qa-body ol {
  margin: 2px 0;
  padding-left: 14px;
}
.qa-body li {
  margin: 1px 0;
}
.qa-body strong {
  color: #020617;
  font-weight: 700;
}
.qa-body pre {
  background: #f8fafc;
  border: 0.4pt solid #e2e8f0;
  border-radius: 3px;
  padding: 3px 5px;
  margin: 3px 0;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 0.86em;
  line-height: 1.25;
  white-space: pre-wrap;
  word-break: break-word;
}
.qa-body code {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 0.88em;
}
.qa-body table {
  width: 100%;
  border-collapse: collapse;
  margin: 3px 0;
  font-size: 0.88em;
}
.qa-body th, .qa-body td {
  border: 0.4pt solid #cbd5e1;
  padding: 2px 4px;
  text-align: left;
}
.density-compact {
  font-size: 7.6pt;
  line-height: 1.32;
}
.density-comfort {
  font-size: 8.6pt;
  line-height: 1.4;
}
"""


def _render_qa_html(q: dict) -> str:
    """Convert a single question + answer_md into a styled HTML block."""
    num = html.escape(str(q.get("original_number") or ""))
    marks = q.get("marks")
    marks_html = f' <span class="qa-marks">[{marks}M]</span>' if marks is not None else ""
    or_html = '<span class="qa-or">OR</span>' if q.get("is_or_choice") else ""

    answer_md = q.get("answer_md") or ""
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


def impose_booklet_pages(mini_pages: list[tuple[int, str]]) -> list[list[tuple[int | None, str]]]:
    """
    Arrange mini-pages into 4-up A4 sheets for A6 pocket booklet printing (double-sided).
    Each pair of A4 sheets (front + back) holds 8 A6 pages (2 booklets stacked vertically,
    cut horizontally across the middle and folded).
    """
    total = len(mini_pages)
    if total == 0:
        return []

    # Pad to multiple of 4 for clean booklet signatures
    padded: list[tuple[int | None, str]] = list(mini_pages)
    while len(padded) % 4 != 0:
        padded.append((None, ""))

    n = len(padded)
    # Build 2-page-wide spreads: [right_back, left_front] for saddle-stitch
    # Spread pairs: (n-1, 0), (1, n-2), (n-3, 2), (3, n-4)...
    spreads: list[tuple[tuple[int | None, str], tuple[int | None, str]]] = []
    left = 0
    right = n - 1
    front = True
    while left < right:
        if front:
            spreads.append((padded[right], padded[left]))
        else:
            spreads.append((padded[left], padded[right]))
        left += 1
        right -= 1
        front = not front

    # Place 2 spreads (4 mini-pages) onto each A4 sheet
    sheets: list[list[tuple[int | None, str]]] = []
    for i in range(0, len(spreads), 2):
        top = spreads[i]
        bottom = spreads[i + 1] if i + 1 < len(spreads) else ((None, ""), (None, ""))
        sheets.append([top[0], top[1], bottom[0], bottom[1]])

    return sheets


def impose_2x2_sheets(mini_pages: list[tuple[int, str]]) -> list[list[tuple[int | None, str]]]:
    """Group mini-pages sequentially in chunks of 4 per A4 sheet (1-4, 5-8, ...)."""
    sheets: list[list[tuple[int | None, str]]] = []
    for i in range(0, len(mini_pages), 4):
        chunk: list[tuple[int | None, str]] = list(mini_pages[i : i + 4])
        while len(chunk) < 4:
            chunk.append((None, ""))
        sheets.append(chunk)
    return sheets


async def generate_revision_pdf(
    *,
    paper_title: str,
    questions: list[dict],
    layout_mode: Literal["2x2_a4", "a6_booklet"] = "2x2_a4",
    density: Literal["compact", "comfort"] = "compact",
) -> tuple[bytes, int, int]:
    """
    Paginate answered questions into A6 mini-pages using Chromium height measurement,
    impose into 2x2 A4 or A6 Pocket Booklet sheets, and export vector PDF bytes.
    Returns: (pdf_bytes, sheet_count, mini_page_count)
    """
    answered = [q for q in questions if q.get("is_selected", True) and q.get("answer_md")]
    if not answered:
        raise ValueError("No answered questions available to export.")

    block_htmls = [_render_qa_html(q) for q in answered]
    density_cls = f"density-{density}"
    max_h = MINI_PAGE_MAX_HEIGHT_PX.get(density, 465)

    async with async_playwright() as p:
        browser = await p.chromium.launch()
        try:
            page = await browser.new_page(viewport={"width": 1200, "height": 1600})

            # Pass 1: Measure each QA block inside exact A6 printable width (94mm)
            measure_html = f"""
            <!DOCTYPE html>
            <html>
            <head><meta charset="utf-8"><style>{BASE_CSS}
            .measure-box {{ width: 94mm; padding: 0; }}
            </style></head>
            <body class="{density_cls}">
              <div class="measure-box">
                {"".join(f'<div class="m-item" data-idx="{i}">{b}</div>' for i, b in enumerate(block_htmls))}
              </div>
            </body>
            </html>
            """
            await page.set_content(measure_html, wait_until="load")
            heights: list[float] = await page.evaluate(
                """() => Array.from(document.querySelectorAll('.m-item')).map(el => el.getBoundingClientRect().height)"""
            )

            # Bin-pack QA blocks into A6 mini-pages
            mini_pages_raw: list[list[str]] = []
            current_blocks: list[str] = []
            current_height = 0.0

            for b_html, h in zip(block_htmls, heights):
                if current_blocks and (current_height + h > max_h):
                    mini_pages_raw.append(current_blocks)
                    current_blocks = [b_html]
                    current_height = h
                else:
                    current_blocks.append(b_html)
                    current_height += h

            if current_blocks:
                mini_pages_raw.append(current_blocks)

            mini_pages: list[tuple[int, str]] = [
                (idx + 1, "".join(blocks)) for idx, blocks in enumerate(mini_pages_raw)
            ]

            if layout_mode == "a6_booklet":
                sheets = impose_booklet_pages(mini_pages)
            else:
                sheets = impose_2x2_sheets(mini_pages)

            safe_title = html.escape(paper_title[:45])
            total_pages = len(mini_pages)

            sheets_html_parts: list[str] = []
            for sheet in sheets:
                cells: list[str] = []
                for page_num, content_html in sheet:
                    if page_num is None:
                        cells.append('<div class="mini-page"></div>')
                    else:
                        cells.append(
                            f'<div class="mini-page">'
                            f'  <div class="mini-content">{content_html}</div>'
                            f'  <div class="mini-footer">'
                            f'    <span>{safe_title}</span>'
                            f'    <span>Page {page_num} / {total_pages}</span>'
                            f'  </div>'
                            f'</div>'
                        )
                sheets_html_parts.append(f'<div class="sheet">{"".join(cells)}</div>')

            final_html = f"""
            <!DOCTYPE html>
            <html>
            <head><meta charset="utf-8"><style>{BASE_CSS}</style></head>
            <body class="{density_cls}">
              {"".join(sheets_html_parts)}
            </body>
            </html>
            """
            await page.set_content(final_html, wait_until="load")
            pdf_bytes = await page.pdf(
                format="A4",
                print_background=True,
                margin={"top": "0mm", "right": "0mm", "bottom": "0mm", "left": "0mm"},
            )

            logger.info(
                "pdf_generated",
                layout_mode=layout_mode,
                density=density,
                mini_pages=total_pages,
                sheets=len(sheets),
                pdf_bytes=len(pdf_bytes),
            )
            return pdf_bytes, len(sheets), total_pages
        finally:
            await browser.close()
