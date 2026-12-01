from collections import defaultdict, deque
import time
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.logging import get_logger

logger = get_logger("rate_limit")

RATE_LIMITED_SUFFIXES = (
    "/upload",
    "/extract",
    "/generate-answers",
    "/export-pdf",
    "/regenerate",
    "/chat",
    "/stream-pipeline",
    "/chat-stream",
)


class SlidingWindowRateLimitMiddleware(BaseHTTPMiddleware):
    """Protect heavy upload/AI/PDF endpoints with an in-memory per-IP sliding window."""

    def __init__(self, app, max_requests: int = 30, window_seconds: int = 60):
        super().__init__(app)
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if request.method == "POST" and path.endswith(RATE_LIMITED_SUFFIXES):
            client_ip = request.client.host if request.client else "unknown"
            now = time.monotonic()
            cutoff = now - self.window_seconds
            bucket = self._hits[client_ip]

            while bucket and bucket[0] < cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])))
                logger.warning(
                    "rate_limit_exceeded",
                    client_ip=client_ip,
                    path=path,
                    limit=self.max_requests,
                    window_seconds=self.window_seconds,
                )
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": "Rate limit exceeded. Please wait before retrying.",
                        "retry_after_seconds": retry_after,
                    },
                    headers={"Retry-After": str(retry_after)},
                )

            bucket.append(now)

        return await call_next(request)
