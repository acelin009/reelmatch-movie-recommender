"""Ranking and beyond-accuracy metrics. All take top-K lists of *item indices*."""
from __future__ import annotations
import numpy as np
from scipy.sparse import csr_matrix


def top_k_unseen(scores: np.ndarray, history: csr_matrix, k: int) -> np.ndarray:
    """Top-k item indices per row after removing every item in that row's history.

    Ties are broken by item index (stable sort), so results are deterministic.
    """
    s = np.array(scores, dtype=np.float64, copy=True)
    for r in range(s.shape[0]):
        s[r, history.indices[history.indptr[r]:history.indptr[r + 1]]] = -np.inf
    return np.argsort(-s, axis=1, kind="stable")[:, :k]


def recall_at_k(top: list[int], relevant: set[int]) -> float:
    """hits in the top-k / number of relevant items (the v1 definition)."""
    return len(set(top) & relevant) / len(relevant) if relevant else float("nan")


def precision_at_k(top: list[int], relevant: set[int]) -> float:
    return len(set(top) & relevant) / len(top) if len(top) else float("nan")


def hit_at_k(top: list[int], relevant: set[int]) -> float:
    return float(len(set(top) & relevant) > 0)


def ndcg_at_k(top: list[int], relevant: set[int]) -> float:
    """Binary-relevance NDCG: gains 1/log2(rank+1), normalised by the best possible ordering."""
    if not relevant:
        return float("nan")
    dcg = sum(1.0 / np.log2(r + 2) for r, item in enumerate(top) if item in relevant)
    ideal = sum(1.0 / np.log2(r + 2) for r in range(min(len(relevant), len(top))))
    return dcg / ideal


def intra_list_diversity(top: list[int], genre_matrix: np.ndarray) -> float:
    """Mean pairwise (1 - Jaccard) distance between the genre sets of the listed movies."""
    g = genre_matrix[list(top)].astype(bool)
    n = len(g)
    if n < 2:
        return 0.0
    inter = g.astype(int) @ g.astype(int).T
    sizes = g.sum(1)
    union = sizes[:, None] + sizes[None, :] - inter
    with np.errstate(divide="ignore", invalid="ignore"):
        dist = np.where(union > 0, 1.0 - inter / union, 0.0)
    return float(dist[np.triu_indices(n, 1)].mean())


def popularity_percentile(item_counts: np.ndarray) -> np.ndarray:
    """0-100 percentile of each item's training-like count (100 = most popular; ties share the average)."""
    from scipy.stats import rankdata
    return (rankdata(item_counts, method="average") - 1) / max(1, len(item_counts) - 1) * 100


def bootstrap_ci(values: np.ndarray, n_boot: int = 2000, seed: int = 0, alpha: float = 0.05):
    """Percentile bootstrap CI for the mean, resampling users with replacement."""
    values = np.asarray(values, dtype=float)
    rng = np.random.default_rng(seed)
    means = values[rng.integers(0, len(values), size=(n_boot, len(values)))].mean(axis=1)
    return float(np.quantile(means, alpha / 2)), float(np.quantile(means, 1 - alpha / 2))


def paired_bootstrap_diff(a: np.ndarray, b: np.ndarray, n_boot: int = 2000, seed: int = 0):
    """Mean(a-b) with a 95% CI, resampling the same users for both systems."""
    d = np.asarray(a, dtype=float) - np.asarray(b, dtype=float)
    lo, hi = bootstrap_ci(d, n_boot, seed)
    return float(d.mean()), lo, hi
