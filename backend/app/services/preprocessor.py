import pymupdf

from app.core.logging import get_logger

logger = get_logger("preprocessor")

IMAGE_MIME_BY_TYPE = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
}


def prepare_paper_images(file_bytes: bytes, file_type: str, dpi: int = 180) -> list[tuple[bytes, str]]:
    """
    Convert an uploaded PDF into a list of (png_bytes, mime_type) pages,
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
            pages.append((pix.tobytes("png"), "image/png"))
            logger.debug("pdf_page_rendered", page_index=idx + 1, width=pix.width, height=pix.height)

    if not pages:
        raise ValueError("Uploaded PDF contains zero pages.")

    return pages
