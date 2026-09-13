"""FastAPI application factory."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ktq.api.routes import router
from ktq.config import Settings
from ktq.planner.engine import Planner
from ktq.providers.registry import build_providers


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="Korea Trip Quest API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.planner = Planner(build_providers(settings))
    app.include_router(router)
    return app


app = create_app()
