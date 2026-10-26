from fastapi.testclient import TestClient
from support import offline_settings

from ktq.main import create_app


def test_plan_lifecycle_round_trips_through_the_client() -> None:
    client = TestClient(create_app(offline_settings()))
    assert client.get("/api/health").json()["status"] == "ok"

    presets = {p["id"]: p for p in client.get("/api/presets").json()}
    seoul = client.get("/api/places", params={"q": "서울"}).json()[0]
    daejeon = client.get("/api/places", params={"q": "대전"}).json()[0]
    busan = client.get("/api/places", params={"q": "부산"}).json()[0]

    res = client.post(
        "/api/plans",
        json={
            "start": seoul,
            "waypoints": [daejeon],
            "end": busan,
            "depart_at": "2026-10-03T08:00:00+09:00",
            "constraints": presets["all_transit"]["constraints"],
            "preset_id": "all_transit",
        },
    )
    assert res.status_code == 200, res.text
    plan = res.json()
    assert plan["segments"][0]["primary"]["modes"]

    backup = plan["segments"][0]["backups"][0]
    res = client.post(
        "/api/plans/select-backup",
        json={"plan": plan, "segment_index": 0, "itinerary_id": backup["id"]},
    )
    assert res.status_code == 200, res.text
    switched = res.json()
    assert switched["segments"][0]["primary"]["id"] == backup["id"]

    res = client.post(
        "/api/plans/replan",
        json={
            "plan": switched,
            "request": {
                "current": seoul,
                "now": "2026-10-03T12:00:00+09:00",
                "next_segment_index": 0,
                "disruption": "missed",
            },
        },
    )
    assert res.status_code == 200, res.text
    assert res.json()["version"] == switched["version"] + 1


def test_plan_needs_a_destination() -> None:
    client = TestClient(create_app(offline_settings()))
    seoul = client.get("/api/places", params={"q": "서울"}).json()[0]
    res = client.post("/api/plans", json={"start": seoul, "depart_at": "2026-10-03T08:00:00+09:00"})
    assert res.status_code == 422
