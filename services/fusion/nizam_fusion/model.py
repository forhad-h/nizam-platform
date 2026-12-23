"""The wire shapes: Nizam's Track (packages/core/src/tracks.ts) and the fusion request."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# The shared classification codes (bayt-al-hikma), lowest first.
LEVELS = ["UNCLASSIFIED", "CUI", "CONFIDENTIAL", "SECRET", "TOP_SECRET"]
Level = Literal["UNCLASSIFIED", "CUI", "CONFIDENTIAL", "SECRET", "TOP_SECRET"]
LABELLED_FIELDS = ["callsign", "country", "altitudeM", "velocityMps", "headingDeg", "verticalRateMps"]


def highest(*levels: str | None) -> Level:
    """The aggregate classification: the highest known label (unknown labels count as TOP_SECRET)."""
    top = 0
    for level in levels:
        if level is None:
            continue
        top = max(top, LEVELS.index(level) if level in LEVELS else len(LEVELS) - 1)
    return LEVELS[top]  # type: ignore[return-value]


class Contributor(BaseModel):
    source: str
    id: str
    #: The report's share of the fused estimate, 0 to 1.
    weight: float


class Track(BaseModel):
    """One track report, field for field as Nizam's API sends it."""

    model_config = ConfigDict(extra="ignore")

    id: str
    source: str
    callsign: str | None = None
    country: str | None = None
    lon: float
    lat: float
    altitudeM: float | None = None
    velocityMps: float | None = None
    headingDeg: float | None = None
    verticalRateMps: float | None = None
    onGround: bool = False
    lastContact: float
    classification: Level | None = None
    fieldLabels: dict[str, Level] | None = None
    #: Set on fused tracks: how sure the fusion is that this is one real object, 0 to 1.
    confidence: float | None = None
    contributors: list[Contributor] | None = None


class SourceModel(BaseModel):
    """What the fusion knows about one feed."""

    #: Position error, one standard deviation, metres.
    sigmaM: float = Field(gt=0)
    #: Whether the feed's ids name the same object from report to report (ADS-B's ICAO24 does, radar plots don't).
    identified: bool
    #: How often a report from this feed is a real object (detection quality), 0 to 1.
    reliability: float = Field(ge=0, le=1)


class Snapshot(BaseModel):
    source: str
    tracks: list[Track]


class FuseRequest(BaseModel):
    snapshots: list[Snapshot]
    sources: dict[str, SourceModel]
    #: Gate size in standard deviations of the combined error.
    gate: float = Field(default=3.0, gt=0)
    #: Likelihood that a gated plot is clutter rather than the object (PDA's "none of these" weight).
    clutter: float = Field(default=0.05, ge=0)


class FuseResponse(BaseModel):
    tracks: list[Track]
