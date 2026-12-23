"""Probabilistic data association (PDA) across feeds.

Each report from a feed whose ids name the same object every time (ADS-B)
anchors a track hypothesis. Reports from feeds without stable ids (radar
plots) are gated around each hypothesis and weighted by how likely each is to
be that object, PDA style: a plot's weight is its Gaussian likelihood times
its feed's reliability, normalised together with a clutter term ("none of
these plots is it"). The fused position is the inverse-variance combination of
the anchor and the weighted plot mean. Plots that no hypothesis claims become
tracks of their own, with the confidence of a single detection.

One cycle, no motion model: the API sends the latest snapshot of every feed,
which is what the dashboard shows. A Kalman filter over time is the next
step when a feed reports faster than the dashboard polls.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .model import Contributor, FuseRequest, SourceModel, Track, highest

EARTH_RADIUS_M = 6_371_008.8
#: What the fusion assumes for a feed it has no model for: identified, loose, half-trusted.
DEFAULT_MODEL = SourceModel(sigmaM=1_000, identified=True, reliability=0.5)
#: A plot this sure to be a hypothesis's object is that object's, and starts no track of its own.
CLAIMED = 0.5


def to_local(lat0: float, lon0: float, lat: float, lon: float) -> tuple[float, float]:
    """East and north offsets in metres from (lat0, lon0): an equirectangular projection, fine within a gate."""
    east = math.radians(lon - lon0) * math.cos(math.radians(lat0)) * EARTH_RADIUS_M
    north = math.radians(lat - lat0) * EARTH_RADIUS_M
    return east, north


def from_local(lat0: float, lon0: float, east: float, north: float) -> tuple[float, float]:
    lat = lat0 + math.degrees(north / EARTH_RADIUS_M)
    lon = lon0 + math.degrees(east / (EARTH_RADIUS_M * math.cos(math.radians(lat0))))
    return lat, lon


@dataclass
class Report:
    track: Track
    model: SourceModel


def _merge_identified(reports: list[Report]) -> dict[str, list[Report]]:
    """Reports of the same id from several identified feeds describe one object."""
    by_id: dict[str, list[Report]] = {}
    for r in reports:
        by_id.setdefault(r.track.id.lower(), []).append(r)
    return by_id


def _anchor(reports: list[Report]) -> tuple[Track, float, float, float, float]:
    """The anchor of a hypothesis: identified reports combined by inverse variance (newest fields win)."""
    newest = max(reports, key=lambda r: r.track.lastContact).track
    w = [1 / r.model.sigmaM**2 for r in reports]
    lat = sum(wi * r.track.lat for wi, r in zip(w, reports)) / sum(w)
    lon = sum(wi * r.track.lon for wi, r in zip(w, reports)) / sum(w)
    sigma = math.sqrt(1 / sum(w))
    miss = math.prod(1 - r.model.reliability for r in reports)
    return newest, lat, lon, sigma, miss


def fuse(req: FuseRequest) -> list[Track]:
    identified: list[Report] = []
    plots: list[Report] = []
    for snap in req.snapshots:
        model = req.sources.get(snap.source, DEFAULT_MODEL)
        for t in snap.tracks:
            (identified if model.identified else plots).append(Report(t, model))

    fused: list[Track] = []
    claimed: set[int] = set()

    for reports in _merge_identified(identified).values():
        base, lat, lon, sigma_a, miss = _anchor(reports)
        gated: list[tuple[int, float, float, float]] = []  # plot index, likelihood, east, north
        for i, p in enumerate(plots):
            east, north = to_local(lat, lon, p.track.lat, p.track.lon)
            s = math.hypot(sigma_a, p.model.sigmaM)
            d = math.hypot(east, north) / s
            if d <= req.gate:
                gated.append((i, math.exp(-0.5 * d * d) * p.model.reliability, east, north))

        total = req.clutter + sum(g[1] for g in gated)
        betas = [(i, lik / total, e, n) for i, lik, e, n in gated] if total > 0 else []
        w_a = 1 / sigma_a**2
        w_r = sum(b / plots[i].model.sigmaM ** 2 for i, b, _, _ in betas)
        east = sum(b / plots[i].model.sigmaM ** 2 * e for i, b, e, _ in betas)
        north = sum(b / plots[i].model.sigmaM ** 2 * n for i, b, _, n in betas)
        f_lat, f_lon = from_local(lat, lon, east / (w_a + w_r), north / (w_a + w_r))

        for i, b, _, _ in betas:
            miss *= 1 - b * plots[i].model.reliability
            if b >= CLAIMED:
                claimed.add(i)

        contributors = [
            Contributor(source=r.track.source, id=r.track.id, weight=round(w_a / (w_a + w_r) / len(reports), 4)) for r in reports
        ] + [
            Contributor(source=plots[i].track.source, id=plots[i].track.id, weight=round(b / plots[i].model.sigmaM ** 2 / (w_a + w_r), 4))
            for i, b, _, _ in betas
            if b > 0.01
        ]
        used_plots = [plots[i].track for i, b, _, _ in betas if b > 0.01]
        fused.append(
            base.model_copy(
                update={
                    "source": "fusion",
                    "lat": f_lat,
                    "lon": f_lon,
                    "lastContact": max([base.lastContact, *(p.lastContact for p in used_plots)]),
                    "classification": highest(*(r.track.classification for r in reports), *(p.classification for p in used_plots)),
                    "fieldLabels": _merge_field_labels(r.track for r in reports),
                    "confidence": round(1 - miss, 4),
                    "contributors": contributors,
                }
            )
        )

    # Plots no hypothesis claimed: objects only that feed sees (or clutter, at its confidence).
    for i, p in enumerate(plots):
        if i in claimed:
            continue
        fused.append(
            p.track.model_copy(
                update={
                    "id": f"{p.track.source}-{p.track.id}",
                    "source": "fusion",
                    "confidence": round(p.model.reliability, 4),
                    "contributors": [Contributor(source=p.track.source, id=p.track.id, weight=1.0)],
                }
            )
        )
    return fused


def _merge_field_labels(tracks) -> dict[str, str] | None:
    merged: dict[str, str] = {}
    for t in tracks:
        for field, level in (t.fieldLabels or {}).items():
            merged[field] = highest(merged.get(field), level)
    return merged or None
