"""RamSpan API. Every private route checks the session and role on the server."""

from __future__ import annotations

import logging
import os
import re

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .channel import (
    CLIENT_CHANNEL,
    MINER_CHANNEL,
    PUBLIC_DENY,
    PUBLIC_METHODS,
    channel,
    client_door_allows,
    is_public,
    miner_door_allows,
)
from .config import ConfigError, load_settings
from .mail import EmailConfigError, Mailer, read_key_file
from .routes import client_routes, demo, miner, public_routes, validator_routes, worker_routes
from .services.context import AppContext, ArtifactStore, ServiceError
from .signing import ServiceSigner
from .store.db import is_contention, make_engine, new_id

log = logging.getLogger("ramspan.api")
SESSION_COOKIE = "ramspan_session"


def build_mailer(settings) -> Mailer:
    """Client emails are on when RAMSPAN_EMAIL_KEY_FILE names a readable key; a key file that is set but unreadable
    stops the start, so a broken setup shows at once instead of as missing emails."""
    if settings.email_key_file is None:
        return Mailer.off()
    try:
        key = read_key_file(settings.email_key_file)
    except EmailConfigError as e:
        raise ConfigError(str(e)) from e
    return Mailer(key, settings.email_from)


def build_context() -> AppContext:
    settings = load_settings()
    return AppContext(
        make_engine(settings.database_url),
        settings,
        ServiceSigner(settings),
        ArtifactStore(settings.artifact_dir),
        mailer=build_mailer(settings),
    )


def create_app(ctx: AppContext | None = None) -> FastAPI:
    ctx = ctx or build_context()
    app = FastAPI(
        title="RamSpan API",
        version="0.1.0",
        description="The RamSpan subnet's intake, queue and public API. In simulation mode the chain, beacon "
        "and GPU workers are simulated, and every number they produce is labelled.",
        openapi_tags=[
            {"name": "public"},
            {"name": "miner"},
            {"name": "validator"},
            {"name": "worker"},
            {"name": "demo"},
            {"name": "client"},
        ],
    )
    app.state.ctx = ctx
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[ctx.settings.public_origin],
        allow_credentials=True,
        allow_methods=["GET", "POST"],
        allow_headers=[
            "content-type",
            "x-ramspan-worker",
            "x-ramspan-hotkey",
            "x-ramspan-timestamp",
            "x-ramspan-signature",
            "idempotency-key",
        ],
    )

    @app.middleware("http")
    async def guard(request: Request, call_next):
        path = request.url.path
        if channel(request) == MINER_CHANNEL and not miner_door_allows(request.method, path):
            return JSONResponse(
                {
                    "error": {
                        "code": "not_on_miner_door",
                        "message": "The miner door serves the miner tool's routes only.",
                    }
                },
                status_code=403,
            )
        if channel(request) == CLIENT_CHANNEL and not client_door_allows(request.method, path):
            return JSONResponse(
                {
                    "error": {
                        "code": "not_on_client_door",
                        "message": "The client door serves the client portal's routes only.",
                    }
                },
                status_code=403,
            )
        if is_public(request) and (request.method not in PUBLIC_METHODS or path.startswith(PUBLIC_DENY)):
            return JSONResponse(
                {
                    "error": {
                        "code": "local_only",
                        "message": "The public site is read-only. Miners and validators use their own tools.",
                    }
                },
                status_code=403,
            )
        if request.method == "POST" and not path.startswith("/v1/worker/"):
            origin = request.headers.get("origin")
            if origin and origin not in ctx.settings.allowed_origins:
                return JSONResponse(
                    {"error": {"code": "bad_origin", "message": "cross-site request refused"}},
                    status_code=403,
                )
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.exception_handler(ServiceError)
    async def service_error(_: Request, exc: ServiceError):
        retry = exc.extra.get("retry_after_s")
        return JSONResponse(
            {"error": {"code": exc.code, "message": exc.message, **exc.extra}},
            status_code=exc.status,
            headers={"Retry-After": str(retry)} if retry else None,
        )

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request: Request, exc: RequestValidationError):
        """The client portal's routes answer a malformed request in the usual error shape, naming each field to
        correct; the other routes keep FastAPI's own answer."""
        if not request.url.path.startswith("/v1/client/"):
            return await request_validation_exception_handler(request, exc)
        fields = [
            {
                "field": ".".join(str(p) for p in e.get("loc", ()) if p not in ("body", "query", "path")),
                "message": str(e.get("msg", "")).removeprefix("Value error, "),
            }
            for e in exc.errors()
        ]
        first = fields[0] if fields else {"field": "", "message": "check the request"}
        message = (
            f"Please check {first['field']}: {first['message']}."
            if first["field"]
            else "Please send a JSON body."
        )
        return JSONResponse(
            {"error": {"code": "invalid_input", "message": message, "fields": fields}}, status_code=422
        )

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception):
        if is_contention(exc):
            # Lost a lock race even after retrying. Nothing was committed, so say so plainly and invite a
            # retry instead of reporting an internal fault.
            return JSONResponse(
                {
                    "error": {
                        "code": "busy",
                        "message": "Many requests arrived at once and nothing was changed. Please try again.",
                    }
                },
                status_code=503,
                headers={"Retry-After": "2"},
            )
        ref = new_id("err")
        log.exception("unhandled error ref=%s path=%s", ref, request.url.path)
        return JSONResponse(
            {
                "error": {
                    "code": "internal",
                    "message": "Something went wrong on our side. Quote this reference to support.",
                    "reference": ref,
                }
            },
            status_code=500,
        )

    for router in (
        public_routes.router,
        miner.router,
        worker_routes.router,
        validator_routes.router,
        demo.router,
        client_routes.router,
    ):
        app.include_router(router)
    return app


LINK_PATH = re.compile(r"(/v1/client/invites/)[^/?\s]+")


class MaskLinkTokens(logging.Filter):
    """A client's invitation or sign-in link carries its token in the path; the access log shows it masked."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(LINK_PATH.sub(r"\1…", a) if isinstance(a, str) else a for a in record.args)
        elif isinstance(record.msg, str):
            record.msg = LINK_PATH.sub(r"\1…", record.msg)
        return True


def run() -> None:
    import uvicorn

    config = uvicorn.Config(
        create_app(), host="127.0.0.1", port=int(os.environ.get("RAMSPAN_API_PORT", "8787")), log_level="info"
    )
    logging.getLogger("uvicorn.access").addFilter(MaskLinkTokens())  # after uvicorn sets up its logging
    uvicorn.Server(config).run()
