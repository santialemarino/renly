# App/server request hardening middleware (SEC-12 — the body-size half).

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.http_errors import CodedHTTPException

# Response body + machine code shared by both 413 paths (declared Content-Length vs streamed overflow).
_TOO_LARGE_DETAIL = "Request body too large."
_TOO_LARGE_CODE = "request_too_large"

# Max accepted request body on every route but the ones listed in _BODY_LIMITS_BY_PATH.
MAX_REQUEST_BODY_BYTES = 1 * 1024 * 1024
# Largest export file the restore routes accept: about 18,000 rows, or ten years of five entries a day.
MAX_RESTORE_FILE_BYTES = 8 * 1024 * 1024
# The restore body is the file plus its multipart boundaries and part headers, which this leaves room for.
MAX_RESTORE_BODY_BYTES = MAX_RESTORE_FILE_BYTES + 64 * 1024

# Exact request paths with their own cap. A backup holds every row its owner has, so it outgrows 1 MiB.
_BODY_LIMITS_BY_PATH = {
    "/restore": MAX_RESTORE_BODY_BYTES,
    "/restore/preview": MAX_RESTORE_BODY_BYTES,
}


# Rejects oversized request bodies with 413. A declared Content-Length over the cap is refused up
# front; bodies without a Content-Length (e.g. chunked transfer-encoding) are counted as they stream
# in and refused once they exceed the cap, so the limit can't be bypassed by omitting the header.
# Pure-ASGI (not BaseHTTPMiddleware) and mounted innermost so the streaming HTTPException is re-raised
# by FastAPI's body parsing straight into the 413 handler, with no middleware in between to wrap it.
class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        max_body_bytes = _BODY_LIMITS_BY_PATH.get(scope["path"], MAX_REQUEST_BODY_BYTES)

        # Fast path: refuse an oversized declared Content-Length before reading any body.
        content_length = Headers(scope=scope).get("content-length")
        if content_length is not None:
            try:
                declared: int | None = int(content_length)
            except ValueError:
                declared = None
            if declared is not None and declared > max_body_bytes:
                response = JSONResponse(status_code=413, content={"detail": _TOO_LARGE_DETAIL, "code": _TOO_LARGE_CODE})
                await response(scope, receive, send)
                return

        received = 0

        # Counts bytes as the body streams in; raises once the cap is crossed. FastAPI re-raises this
        # HTTPException out of its body parsing, so it lands in the standard 413 response.
        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > max_body_bytes:
                    raise CodedHTTPException(status_code=413, detail=_TOO_LARGE_DETAIL, code=_TOO_LARGE_CODE)
            return message

        await self.app(scope, limited_receive, send)
