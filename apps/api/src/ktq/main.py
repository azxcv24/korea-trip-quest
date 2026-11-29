"""FastAPI application factory.

`ktq.main:app` is created on first access, so importing this module (tests, scripts) neither
reads `.env` nor opens the cache.
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from ktq.api.routes import router
from ktq.config import Settings
from ktq.planner.engine import Planner
from ktq.providers.registry import build_services


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    # httpx logs full request URLs at INFO; TAGO and ODsay carry their API keys in the query.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    services = build_services(settings)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        await services.aclose()

    app = FastAPI(title="Korea Trip Quest API", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        # The default handler echoes the offending input back; that fails on NaN/Infinity (500)
        # and would return whole plan bodies. Location, message and type are enough.
        detail = [{k: e.get(k) for k in ("loc", "msg", "type")} for e in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": detail})

    app.state.services = services
    app.state.planner = Planner(services.providers)
    app.include_router(router)
    return app


_app: FastAPI | None = None


def __getattr__(name: str) -> FastAPI:
    # uvicorn ktq.main:app — built lazily on first access
    global _app
    if name != "app":
        raise AttributeError(name)
    if _app is None:
        _app = create_app()
    return _app
