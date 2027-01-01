"""FastAPI application entrypoint, lifespan management, and optional static PWA serve."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.config import Settings, get_settings
from app.entrypoints.deps import AppState, build_app_state
from app.entrypoints.routers.actions import router as actions_router
from app.entrypoints.routers.telemetry import router as telemetry_router

_DEFAULT_STATIC_DIR = Path(__file__).resolve().parents[3] / "frontend" / "dist"


def create_app(
    settings: Settings | None = None,
    *,
    start_collectors: bool = True,
    state: AppState | None = None,
    static_dir: Path | None = None,
) -> FastAPI:
    """Build and configure the FastAPI application."""
    resolved_settings = settings if settings is not None else get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        console_state = state if state is not None else build_app_state(resolved_settings)
        app.state.console = console_state
        if start_collectors:
            await console_state.start_collectors()
        try:
            yield
        finally:
            await console_state.stop_collectors()

    application = FastAPI(
        title="Orca Remote Console",
        version="0.1.0",
        lifespan=lifespan,
    )
    application.include_router(telemetry_router)
    application.include_router(actions_router)

    dist_path = static_dir if static_dir is not None else _DEFAULT_STATIC_DIR
    if dist_path.is_dir():
        application.mount("/", StaticFiles(directory=str(dist_path), html=True), name="pwa")

    return application


app = create_app()


if __name__ == "__main__":
    import uvicorn

    cfg = get_settings()
    uvicorn.run(app, host=cfg.host, port=cfg.port)
