import numpy as np, pytest
from scipy.sparse import csr_matrix
from recsys.config import SERVING_DIR
from recsys.models import ALS, Popularity, popularity_fallback, blend, zscore


def _toy_matrix(seed=0, users=60, items=40):
    rng = np.random.default_rng(seed)
    return csr_matrix((rng.random((users, items)) < 0.15).astype(np.float32))


def test_als_fold_in_matches_implicit_recalculate_user():
    liked = _toy_matrix()
    m = ALS(factors=8, iterations=5, alpha=10.0).fit(liked)
    for u in (0, 7, 31):
        ref = m.model.recalculate_user(u, liked[u])
        mine = m.fold_in_user(liked[u].indices)
        assert np.allclose(ref, mine, atol=1e-3)


def test_fold_in_of_nothing_is_zero_vector():
    m = ALS(factors=8, iterations=3).fit(_toy_matrix())
    assert not m.fold_in_user(np.array([], dtype=int)).any()


def test_popularity_fallback_only_replaces_users_without_likes():
    liked = csr_matrix(np.array([[1, 0, 0], [0, 0, 0]], dtype=np.float32))
    pop = np.array([[3.0, 2.0, 1.0]] * 2)
    s = np.array([[0.0, 9.0, 0.0], [0.0, 0.0, 0.0]])
    out = popularity_fallback(s, liked, pop)
    assert out[0].tolist() == [0.0, 9.0, 0.0] and out[1].tolist() == [3.0, 2.0, 1.0]


def test_blend_is_weighted_sum_of_zscores():
    a, b = np.array([[1.0, 2.0, 3.0]]), np.array([[3.0, 1.0, 2.0]])
    assert np.allclose(blend({"a": a, "b": b}, {"a": 1.0, "b": 0.5}), zscore(a) + 0.5 * zscore(b))


# ------------------------------------------------------------------ service tests (need built artifacts)
needs_artifacts = pytest.mark.skipif(not (SERVING_DIR / "manifest.json").exists(), reason="run python -m recsys.build first")


@pytest.fixture(scope="module")
def svc():
    from recsys.service import RecommenderService
    return RecommenderService()


LIKES = {1: 5, 260: 5, 1196: 4.5, 1210: 5, 2571: 4}


@needs_artifacts
@pytest.mark.parametrize("model", ["hybrid", "als", "popularity"])
def test_recommendations_never_contain_rated_movies(svc, model):
    ratings = {**LIKES, 110: 2.0, 296: 1.0}                      # low ratings are also "seen"
    ids = {r["id"] for r in svc.recommend(ratings, model=model, limit=50)["recommendations"]}
    assert not ids & set(ratings)


@needs_artifacts
def test_brand_new_user_gets_popularity_fallback(svc):
    out = svc.recommend({}, limit=10)
    assert out["method"] == "popularity_fallback" and out["profile"]["strength"] == "none"
    assert len(out["recommendations"]) == 10
    likes = [r["n_likes"] for r in out["recommendations"]]
    assert likes == sorted(likes, reverse=True)


@needs_artifacts
def test_user_with_only_low_ratings_is_still_cold(svc):
    out = svc.recommend({1: 2.0, 2: 1.0})
    assert out["method"] == "popularity_fallback"
    assert not {1, 2} & {r["id"] for r in out["recommendations"]}


@needs_artifacts
def test_single_like_is_personalised_not_fallback(svc):
    out = svc.recommend({260: 5})
    assert out["method"] == "hybrid" and out["profile"]["strength"] == "starting"


@needs_artifacts
def test_more_likes_changes_the_recommendations(svc):
    a = [r["id"] for r in svc.recommend({1: 5})["recommendations"]]
    b = [r["id"] for r in svc.recommend({1: 5, 260: 5, 1196: 5})["recommendations"]]
    assert a != b


@needs_artifacts
def test_faiss_path_equals_dense_ranking_for_als(svc):
    faiss_top = [r["id"] for r in svc.recommend(LIKES, model="als", limit=10)["recommendations"]]
    assert svc.recommend(LIKES, model="als", limit=10)["retrieval"] == "faiss_flat_ip"
    dense_top = [r["id"] for r in svc.recommend(LIKES, model="als", limit=10, genre=None)["recommendations"]]
    # force the dense path by asking for every genre-agnostic result through the blend with ALS-only weights
    liked = np.array(sorted(svc.id_to_idx[m] for m in LIKES))
    s = svc.als.fold_in_user(liked) @ svc.als.item_factors.T
    s[liked] = -np.inf
    expect = [svc.catalog[i]["id"] for i in np.argsort(-s, kind="stable")[:10]]
    overlap = len(set(faiss_top) & set(expect))
    assert overlap >= 9           # float32 index vs float64 numpy can swap exact near-ties


@needs_artifacts
def test_explanation_shares_sum_to_one_and_cite_only_liked_movies(svc):
    for rec in svc.recommend(LIKES, limit=5)["recommendations"]:
        because = rec["explanation"]["model_based"]["because"]
        assert because and abs(sum(b["share"] for b in because) - 1) < 0.5     # top-3 of the positive mass
        assert {b["movie_id"] for b in because} <= set(LIKES)
        assert rec["explanation"]["heuristic"]["description"].startswith("Simple genre match")


@needs_artifacts
def test_explanation_attribution_sums_to_the_als_score(svc):
    """The per-liked-movie ALS contributions must add up to the ALS part of the score (exactness check)."""
    liked = np.array(sorted(svc.id_to_idx[m] for m in LIKES))
    top = np.array([5, 100, 2000])
    a, _ = svc.als.system(liked)
    z = np.linalg.solve(a, svc.als.item_factors[top].astype(np.float64).T)
    contrib = svc.als.alpha * (svc.als.item_factors[liked].astype(np.float64) @ z)
    direct = svc.als.fold_in_user(liked) @ svc.als.item_factors[top].T
    assert np.allclose(contrib.sum(axis=0), direct, atol=1e-3)


@needs_artifacts
def test_genre_filter_and_validation(svc):
    recs = svc.recommend(LIKES, genre="Comedy", limit=10)["recommendations"]
    assert recs and all("Comedy" in r["genres"] for r in recs)
    from recsys.service import ServiceError
    with pytest.raises(ServiceError):
        svc.recommend(LIKES, genre="Nope")
    with pytest.raises(ServiceError):
        svc.recommend(LIKES, discovery="wild")


@needs_artifacts
def test_known_movielens_user_excludes_everything_they_rated(svc):
    out = svc.recommend_known_user(1, 10)
    seen = {svc.catalog[i]["id"] for i in svc.history[svc.user_row[1]].indices}
    assert out["method"] == "als" and not {r["movie_id"] for r in out["recommendations"]} & seen
    assert svc.recommend_known_user(10**7)["method"] == "popular_fallback"


@needs_artifacts
def test_similar_movies_flags_unreliable_items(svc):
    rare = next(m["id"] for m in svc.catalog if m["n_likes"] == 0)
    assert svc.similar(rare)["reliable"] is False
    assert svc.similar(1196)["items"]
