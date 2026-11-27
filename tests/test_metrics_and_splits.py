import numpy as np, pandas as pd
from scipy.sparse import csr_matrix
from recsys import metrics as M
from recsys.data import per_user_split, global_time_split, to_csr


def test_recall_precision_hit_ndcg_by_hand():
    top, rel = [5, 1, 9, 3], {1, 3, 7}
    assert M.recall_at_k(top, rel) == 2 / 3
    assert M.precision_at_k(top, rel) == 2 / 4
    assert M.hit_at_k(top, rel) == 1.0 and M.hit_at_k([0, 2], rel) == 0.0
    dcg = 1 / np.log2(3) + 1 / np.log2(5)            # hits at ranks 2 and 4
    ideal = 1 + 1 / np.log2(3) + 1 / np.log2(4)      # 3 relevant, 4 slots
    assert np.isclose(M.ndcg_at_k(top, rel), dcg / ideal)


def test_ndcg_is_one_for_perfect_list_and_nan_without_relevant():
    assert np.isclose(M.ndcg_at_k([1, 2, 3], {1, 2}), 1.0)
    assert np.isnan(M.recall_at_k([1], set())) and np.isnan(M.ndcg_at_k([1], set()))


def test_top_k_unseen_never_returns_history_and_breaks_ties_by_index():
    scores = np.array([[0.9, 0.8, 0.8, 0.1], [0.1, 0.5, 0.5, 0.9]])
    history = csr_matrix(np.array([[1, 0, 0, 0], [0, 0, 0, 1]]))
    top = M.top_k_unseen(scores, history, 2)
    assert top.tolist() == [[1, 2], [1, 2]]


def test_intra_list_diversity():
    g = np.array([[1, 0], [1, 0], [0, 1]])
    assert M.intra_list_diversity([0, 1], g) == 0.0           # identical genres
    assert M.intra_list_diversity([0, 2], g) == 1.0           # disjoint genres
    assert np.isclose(M.intra_list_diversity([0, 1, 2], g), 2 / 3)


def test_popularity_percentile_extremes():
    p = M.popularity_percentile(np.array([0, 5, 100]))
    assert p[0] == 0 and p[2] == 100


def test_bootstrap_ci_contains_mean_and_is_reproducible():
    x = np.random.default_rng(1).random(200)
    lo, hi = M.bootstrap_ci(x, seed=3)
    assert lo < x.mean() < hi and (lo, hi) == M.bootstrap_ci(x, seed=3)


def _toy_ratings():
    rows = []
    for u in range(3):
        for k in range(20):
            rows.append({"u": u, "i": k, "movieId": k, "rating": 4.0 if k % 2 else 2.0, "timestamp": 1000 + k})
    return pd.DataFrame(rows)


def test_per_user_split_is_chronological_disjoint_and_sized():
    r = _toy_ratings()
    train, val, test = per_user_split(r)
    assert len(train) + len(val) + len(test) == len(r)
    for u in range(3):
        tr, va, te = (f[f.u == u] for f in (train, val, test))
        assert len(te) == 4 and len(va) == 4 and len(tr) == 12          # ceil(0.2*20) each
        assert tr.timestamp.max() < va.timestamp.min() <= va.timestamp.max() < te.timestamp.min()
        assert not (set(tr.i) & set(te.i)) and not (set(va.i) & set(te.i))


def test_global_time_split_respects_cutoffs():
    r = _toy_ratings()
    tr, va, te = global_time_split(r)
    assert tr.timestamp.max() < va.timestamp.min() and va.timestamp.max() < te.timestamp.min()


def test_to_csr_likes_only_is_binary():
    m = to_csr(_toy_ratings(), 3, 20, likes_only=True)
    assert set(m.data) == {1.0} and m.nnz == 30
