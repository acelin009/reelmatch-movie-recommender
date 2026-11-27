import pytest
from fastapi.testclient import TestClient
from recsys.config import SERVING_DIR

pytestmark = pytest.mark.skipif(not (SERVING_DIR / "manifest.json").exists(), reason="run python -m recsys.build first")


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("RECOMMENDER_DB", str(tmp_path / "t.db"))
    import app as A
    with TestClient(A.app) as c:
        yield c


def test_user_rating_lifecycle_and_persistence(client):
    uid = client.post("/api/users", json={"name": "Ada"}).json()["id"]
    assert client.put(f"/api/users/{uid}/ratings/1", json={"rating": 4.5}).status_code == 200
    assert client.put(f"/api/users/{uid}/ratings/1", json={"rating": 3.0}).status_code == 200   # update, not duplicate
    items = client.get(f"/api/users/{uid}/ratings").json()["items"]
    assert len(items) == 1 and items[0]["user_rating"] == 3.0
    assert client.delete(f"/api/users/{uid}/ratings/1").status_code == 204
    assert client.delete(f"/api/users/{uid}/ratings/1").status_code == 404


def test_validation_and_unknown_resources(client):
    uid = client.post("/api/users").json()["id"]
    assert client.put(f"/api/users/{uid}/ratings/1", json={"rating": 4.3}).status_code == 422
    assert client.put(f"/api/users/{uid}/ratings/1", json={"rating": 6}).status_code == 422
    assert client.put(f"/api/users/{uid}/ratings/99999999", json={"rating": 4}).status_code == 404
    assert client.get("/api/users/does-not-exist/recommendations").status_code == 404
    assert client.get("/api/movies/99999999").status_code == 404
    assert client.get("/api/movies?genre=Nope").status_code == 422
    assert client.get("/api/movies?limit=1000").status_code == 422
    assert client.get(f"/api/users/{uid}/recommendations?model=magic").status_code == 422
    assert client.get("/recommendations/0").status_code == 400


def test_new_user_flow_cold_to_personalised_and_filters_rated(client):
    uid = client.post("/api/users").json()["id"]
    cold = client.get(f"/api/users/{uid}/recommendations").json()
    assert cold["method"] == "popularity_fallback"
    for mid, stars in ((1, 5), (260, 5), (1196, 4.5), (2, 1.0)):
        client.put(f"/api/users/{uid}/ratings/{mid}", json={"rating": stars})
    warm = client.get(f"/api/users/{uid}/recommendations?limit=20").json()
    assert warm["method"] == "hybrid" and warm["profile"]["liked"] == 3 and warm["profile"]["rated"] == 4
    assert not {1, 260, 1196, 2} & {r["id"] for r in warm["recommendations"]}


def test_search_and_v1_endpoint(client):
    r = client.get("/api/movies?q=toy story&limit=3").json()
    assert r["items"][0]["title"].startswith("Toy Story")
    v1 = client.get("/recommendations/1?limit=5").json()
    assert v1["method"] == "als" and len(v1["recommendations"]) == 5


def test_model_lab_and_disabled_posters(client):
    assert client.get("/api/model-lab").status_code in (200, 404)
    assert client.get("/api/poster/1").status_code == 404           # no TMDB key in the test env
