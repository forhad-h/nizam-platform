from fastapi.testclient import TestClient

from nizam_fusion.app import app

client = TestClient(app)


def test_health():
    assert client.get("/health").json() == {"status": "ok"}


def test_fuse_round_trip_leaves_out_empty_fields():
    body = {
        "snapshots": [
            {"source": "synthetic", "tracks": [{"id": "syn00000", "source": "synthetic", "lon": 120, "lat": 24, "lastContact": 5, "onGround": False}]}
        ],
        "sources": {"synthetic": {"sigmaM": 50, "identified": True, "reliability": 0.9}},
    }
    res = client.post("/fuse", json=body)
    assert res.status_code == 200
    (track,) = res.json()["tracks"]
    assert track["source"] == "fusion" and track["confidence"] == 0.9
    # Unlabelled inputs make an UNCLASSIFIED track; empty fields stay out.
    assert track["classification"] == "UNCLASSIFIED"
    assert "fieldLabels" not in track and "callsign" not in track


def test_rejects_bad_models():
    res = client.post("/fuse", json={"snapshots": [], "sources": {"x": {"sigmaM": 0, "identified": True, "reliability": 2}}})
    assert res.status_code == 422
