import math

from nizam_fusion.model import FuseRequest, Snapshot, SourceModel, Track
from nizam_fusion.pda import fuse, from_local, to_local

ADSB = SourceModel(sigmaM=50, identified=True, reliability=0.9)
RADAR = SourceModel(sigmaM=500, identified=False, reliability=0.6)


def track(id: str, source: str, lat: float, lon: float, **extra) -> Track:
    return Track(id=id, source=source, lat=lat, lon=lon, lastContact=100, callsign=extra.pop("callsign", None), **extra)


def offset(lat: float, lon: float, east: float, north: float) -> tuple[float, float]:
    return from_local(lat, lon, east, north)


def request(adsb: list[Track], radar: list[Track]) -> FuseRequest:
    return FuseRequest(
        snapshots=[Snapshot(source="adsb", tracks=adsb), Snapshot(source="radar", tracks=radar)],
        sources={"adsb": ADSB, "radar": RADAR},
    )


def test_local_projection_round_trips():
    e, n = to_local(24, 120, *offset(24, 120, 1200, -800))
    assert math.isclose(e, 1200, abs_tol=0.01) and math.isclose(n, -800, abs_tol=0.01)


def test_a_radar_plot_near_an_aircraft_corroborates_it():
    lat, lon = offset(24, 120, 300, 0)  # 300 m east of the ADS-B position
    out = fuse(request([track("abc123", "adsb", 24, 120, callsign="EVA25")], [track("p1", "radar", lat, lon)]))
    assert len(out) == 1
    t = out[0]
    assert t.source == "fusion" and t.id == "abc123" and t.callsign == "EVA25"
    # ADS-B is ten times more precise, so the fused position stays near it but moves toward the plot.
    east, _ = to_local(24, 120, t.lat, t.lon)
    assert 0 < east < 10
    # Two independent detections are surer than ADS-B alone (0.9).
    assert t.confidence is not None and t.confidence > 0.9
    assert [c.source for c in t.contributors] == ["adsb", "radar"]


def test_far_plots_are_tracks_of_their_own():
    lat, lon = offset(24, 120, 20_000, 0)
    out = fuse(request([track("abc123", "adsb", 24, 120)], [track("p9", "radar", lat, lon)]))
    by_id = {t.id: t for t in out}
    assert set(by_id) == {"abc123", "radar-p9"}
    assert by_id["abc123"].confidence == 0.9  # ADS-B alone
    assert by_id["radar-p9"].confidence == 0.6 and by_id["radar-p9"].callsign is None


def test_two_plots_in_one_gate_share_the_association():
    near = offset(24, 120, 100, 0)
    farther = offset(24, 120, 0, 900)
    out = fuse(request([track("abc123", "adsb", 24, 120)], [track("p1", "radar", *near), track("p2", "radar", *farther)]))
    t = next(x for x in out if x.id == "abc123")
    weights = {c.id: c.weight for c in t.contributors}
    assert weights["p1"] > weights["p2"] > 0


def test_the_same_aircraft_from_two_identified_feeds_is_one_track():
    req = FuseRequest(
        snapshots=[
            Snapshot(source="adsb", tracks=[track("ABC123", "adsb", 24, 120)]),
            Snapshot(source="mlat", tracks=[track("abc123", "mlat", *offset(24, 120, 40, 0))]),
        ],
        sources={"adsb": ADSB, "mlat": SourceModel(sigmaM=100, identified=True, reliability=0.8)},
    )
    out = fuse(req)
    assert len(out) == 1 and out[0].confidence == round(1 - 0.1 * 0.2, 4)


def test_labels_are_the_highest_of_what_went_in():
    out = fuse(
        request(
            [track("abc123", "adsb", 24, 120, classification="UNCLASSIFIED", fieldLabels={"callsign": "CUI"})],
            [track("p1", "radar", *offset(24, 120, 100, 0), classification="CONFIDENTIAL")],
        )
    )
    assert out[0].classification == "CONFIDENTIAL"
    assert out[0].fieldLabels == {"callsign": "CUI"}


def test_unknown_feeds_are_treated_as_identified_and_loose():
    out = fuse(FuseRequest(snapshots=[Snapshot(source="mystery", tracks=[track("x1", "mystery", 24, 120)])], sources={}))
    assert out[0].confidence == 0.5
