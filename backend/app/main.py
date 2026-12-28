"""
Sunset Group Daily Call Activity Dashboard — FastAPI Backend
"""
from __future__ import annotations

import asyncio
import logging
import os

# Disable compiled Cython C-extensions in SQLAlchemy to support Windows Application Control environments
os.environ["DISABLE_SQLALCHEMY_CEXT"] = "1"

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.core.config import settings
from app.api.v1.router import api_router
from app.db.session import engine
from app.db.base import Base  # noqa: F401 — imports all models so metadata is populated
from app.db.ensure_columns import ensure_schema_updates

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan — create tables in dev and ensure safe schema updates."""
    if settings.DEBUG:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    await ensure_schema_updates(engine, settings.is_sqlite)

    # Pull New Assignment leads from the Sunset CRM every few minutes
    sync_task = None
    from app.services import crm_assignment_service

    if settings.SUNSET_CRM_SYNC_MINUTES > 0:
        sync_task = asyncio.create_task(crm_assignment_service.sync_loop())
    # Lead Exchange (New Assignment not dialed in time) and Junk leads
    exchange_task = None
    if settings.LEAD_EXCHANGE_MINUTES > 0:
        from app.services import lead_exchange_service

        lead_exchange_service.LOOP_MINUTES = settings.LEAD_EXCHANGE_MINUTES
        exchange_task = asyncio.create_task(lead_exchange_service.exchange_loop())
    yield
    if sync_task:
        sync_task.cancel()
    if exchange_task:
        exchange_task.cancel()


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description=(
        "Backend API for the Sunset Group Daily Call Activity Dashboard. "
        "Manages daily call activity, meeting time, and sales/collection reports."
    ),
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

# ─── CORS ─────────────────────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_origin_regex=r"^https?://([a-zA-Z0-9-]+\.)*sunsetgroupbd\.com(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ─── Routers ──────────────────────────────────────────────────────────────────
app.include_router(api_router, prefix="/api/v1")

# ─── Static Uploads ───────────────────────────────────────────────────────────
# Keep uploads inside backend/uploads even if process starts from root workspace
backend_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
uploads_dir = os.path.join(backend_root, "uploads")
os.makedirs(uploads_dir, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=uploads_dir), name="uploads")


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Unhandled server error: {exc}", exc_info=True)
    origin = request.headers.get("origin")
    headers: dict[str, str] = {}
    if origin and ("sunsetgroupbd.com" in origin or origin in settings.allowed_origins_list):
        headers["Access-Control-Allow-Origin"] = origin
        headers["Access-Control-Allow-Credentials"] = "true"
    return JSONResponse(
        status_code=500,
        # the details (SQL etc.) go to the server log only; people get a plain message
        content={"detail": "Something went wrong on the server. Please try again; if it keeps happening, tell the admin."},
        headers=headers,
    )


@app.get("/health", tags=["Health"])
async def health_check():
    """Simple health check endpoint."""
    return {"status": "ok", "app": settings.APP_NAME, "version": settings.APP_VERSION}

