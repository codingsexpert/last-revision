import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.health import router as health_router
from app.api.observability import router as observability_router
from app.api.papers import router as papers_router
from app.api.questions import router as questions_router
from app.core.config import settings
from app.core.logging import configure_logging, get_logger
from app.core.middleware import TraceIDMiddleware
from app.core.rate_limit import SlidingWindowRateLimitMiddleware
from app.services.pdf_engine import shutdown_pdf_engine, warm_pdf_engine

configure_logging(settings.LOG_LEVEL)
logger = get_logger("app")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    warmup_task = asyncio.create_task(warm_pdf_engine())
    try:
        yield
    finally:
        warmup_task.cancel()
        await shutdown_pdf_engine()


def create_app() -> FastAPI:
    """Create and configure the FastAPI application."""
    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.FRONTEND_URL, "http://127.0.0.1:3000"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Trace-ID"],
    )
    app.add_middleware(SlidingWindowRateLimitMiddleware, max_requests=30, window_seconds=60)
    app.add_middleware(TraceIDMiddleware)

    app.include_router(health_router)
    app.include_router(papers_router)
    app.include_router(questions_router)
    app.include_router(observability_router)

    logger.info(
        "app_initialized",
        environment=settings.APP_ENV,
        frontend_url=settings.FRONTEND_URL,
    )
    return app


app = create_app()
