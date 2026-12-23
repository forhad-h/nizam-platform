"""HTTP front of the fusion service: POST /fuse, GET /health."""

from fastapi import FastAPI

from .model import FuseRequest, FuseResponse
from .pda import fuse

app = FastAPI(title="Nizam track fusion", version="0.1.0")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/fuse", response_model=FuseResponse, response_model_exclude_none=True)
def fuse_tracks(req: FuseRequest) -> FuseResponse:
    """Fuses the latest snapshot of every feed into one set of tracks."""
    return FuseResponse(tracks=fuse(req))
