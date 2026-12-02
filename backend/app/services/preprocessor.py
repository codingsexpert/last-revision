from typing import Optional
import pymupdf

from app.core.logging import get_logger

logger = get_logger("preprocessor")

IMAGE_MIME_BY_TYPE = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
}


def prepare_paper_input(
    file_bytes: bytes,
    file_type: str,
    dpi: int = 150,
) -> tuple[list[tuple[bytes, str]], Optional[str], int]:
    """
    Prepare uploaded question paper for extraction:
    - For plain digital text-based PDFs without images or vector drawings (math bars, diagrams),
      return fast extracted text.
    - For scanned PDFs or PDFs with embedded diagrams/vector math lines, render lightweight JPEG pages.
    - For uploaded images, pass the original image bytes directly.
    Returns: (pages, extracted_text, page_count)
    """
    normalized = file_type.lower().strip()
    if normalized != "pdf":
        mime = IMAGE_MIME_BY_TYPE.get(normalized, "image/png")
        return [(file_bytes, mime)], None, 1

    with pymupdf.open(stream=file_bytes, filetype="pdf") as doc:
        page_count = len(doc)
        if page_count == 0:
            raise ValueError("Uploaded PDF contains zero pages.")

        page_texts: list[str] = []
        has_visual_elements = False
        for page in doc:
            txt = (page.get_text("text") or "").strip()
            page_texts.append(txt)
            # Vector drawings include Boolean overlines, fraction bars, circuit diagrams, tables
            if page.get_images(full=False) or len(page.get_drawings()) > 4:
                has_visual_elements = True

        combined_text = "\n\n".join(
            f"--- Page {idx + 1} ---\n{txt}" for idx, txt in enumerate(page_texts) if txt
        ).strip()

        # Pure digital text fast path (no images or vector diagrams/overlines)
        if (
            not has_visual_elements
            and len(combined_text) >= 80
            and all(len(t) >= 30 for t in page_texts)
        ):
            logger.debug("pdf_text_fast_path", pages=page_count, chars=len(combined_text))
            return [], combined_text, page_count

        pages: list[tuple[bytes, str]] = []
        zoom = dpi / 72.0
        matrix = pymupdf.Matrix(zoom, zoom)
        for idx, page in enumerate(doc):
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            pages.append((pix.tobytes("jpeg", jpg_quality=85), "image/jpeg"))
            logger.debug("pdf_page_rendered", page_index=idx + 1, width=pix.width, height=pix.height)

    return pages, None, page_count


def prepare_paper_images(file_bytes: bytes, file_type: str, dpi: int = 135) -> list[tuple[bytes, str]]:
    """
    Convert an uploaded PDF into a list of compressed JPEG pages,
    or wrap a single uploaded image directly.
    """
    normalized = file_type.lower().strip()
    if normalized != "pdf":
        mime = IMAGE_MIME_BY_TYPE.get(normalized, "image/png")
        return [(file_bytes, mime)]

    pages: list[tuple[bytes, str]] = []
    zoom = dpi / 72.0
    matrix = pymupdf.Matrix(zoom, zoom)

    with pymupdf.open(stream=file_bytes, filetype="pdf") as doc:
        for idx, page in enumerate(doc):
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            pages.append((pix.tobytes("jpeg", jpg_quality=85), "image/jpeg"))
            logger.debug("pdf_page_rendered", page_index=idx + 1, width=pix.width, height=pix.height)

    if not pages:
        raise ValueError("Uploaded PDF contains zero pages.")

    return pages
