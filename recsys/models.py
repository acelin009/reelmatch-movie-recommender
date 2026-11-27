"""Score-producing models. Every model returns a dense (n_users x n_items) score matrix.

Two ways to score a user:
  * from a history matrix of *liked* items  (works for brand-new users: "fold-in")
  * (ALS only) from the user's trained latent vector (only for users present at training time)
"""
from __future__ import annotations
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix, diags
from sklearn.feature_extraction.text import TfidfVectorizer
from implicit.als import AlternatingLeastSquares


def zscore(scores: np.ndarray) -> np.ndarray:
    """Per-row standardisation, so scores from different models can be blended."""
    mu = scores.mean(axis=1, keepdims=True)
    sd = scores.std(axis=1, keepdims=True)
    return (scores - mu) / np.where(sd < 1e-12, 1.0, sd)


class Popularity:
    """Score = number of users who liked the movie in the training data (same for everyone)."""
    name = "popularity"

    def fit(self, liked: csr_matrix):
        self.counts = np.asarray(liked.sum(axis=0)).ravel().astype(np.float64)
        return self

    def score(self, liked: csr_matrix) -> np.ndarray:
        return np.tile(self.counts, (liked.shape[0], 1))


class ContentProfile:
    """Rank movies by cosine similarity to the sum of the TF-IDF vectors of the user's liked movies."""
    name = "content"

    def __init__(self, features: csr_matrix):
        self.features = features.tocsr()

    @staticmethod
    def make_features(movies, variant: str) -> csr_matrix:
        genres = movies.genres.fillna("").str.replace("(no genres listed)", "", regex=False)
        if variant == "title_genres":      # the v1 baseline: title words + genres, uni+bigrams
            text = movies.title.fillna("") + " " + genres.str.replace("|", " ", regex=False)
            return TfidfVectorizer(stop_words="english", ngram_range=(1, 2)).fit_transform(text).tocsr()
        if variant == "genres":            # genres only, IDF-weighted
            return TfidfVectorizer(token_pattern=r"[^|]+", lowercase=True).fit_transform(genres).tocsr()
        if variant == "genres_decade":     # genres + release decade token
            dec = movies.year.apply(lambda y: "" if pd.isna(y) else f"decade{int(y) // 10 * 10}")
            text = genres + "|" + dec
            return TfidfVectorizer(token_pattern=r"[^|]+", lowercase=True).fit_transform(text).tocsr()
        raise ValueError(variant)

    def fit(self, liked: csr_matrix = None):
        return self

    def score(self, liked: csr_matrix) -> np.ndarray:
        profiles = liked @ self.features
        return np.asarray((profiles @ self.features.T).todense())


class ItemKNN:
    """Item-item cosine similarity on binary likes. score(u, i) = sum of sim(i, j) over j liked by u."""
    name = "item_knn"

    def __init__(self, shrink: float = 10.0):
        self.shrink = shrink

    def fit(self, liked: csr_matrix):
        co = (liked.T @ liked).tocsr().astype(np.float32)
        co.setdiag(0)
        co.eliminate_zeros()
        n = np.asarray(liked.sum(axis=0)).ravel().astype(np.float32)
        inv = diags(1.0 / np.sqrt(np.maximum(n, 1)))
        sim = inv @ co @ inv
        # shrinkage: damp similarities that rest on very few co-raters
        co_shrunk = co.copy()
        co_shrunk.data = co.data / (co.data + self.shrink)
        self.sim = sim.multiply(co_shrunk).tocsr()
        return self

    def score(self, liked: csr_matrix) -> np.ndarray:
        return np.asarray((liked @ self.sim).todense())


class ALS:
    """Implicit-feedback ALS (Hu, Koren, Volinsky 2008) with an exact least-squares fold-in.

    Liked items get confidence `alpha`, everything else is an unobserved zero (not a dislike).
    """
    name = "als"

    def __init__(self, factors=64, regularization=0.1, iterations=20, alpha=10.0, seed=42):
        self.factors, self.regularization, self.iterations = factors, regularization, iterations
        self.alpha, self.seed = alpha, seed

    def fit(self, liked: csr_matrix):
        self.model = AlternatingLeastSquares(factors=self.factors, regularization=self.regularization,
                                             iterations=self.iterations, alpha=self.alpha,
                                             random_state=self.seed, num_threads=1)
        self.model.fit(liked, show_progress=False)
        self.user_factors = np.asarray(self.model.user_factors, dtype=np.float32)
        self.item_factors = np.ascontiguousarray(self.model.item_factors, dtype=np.float32)
        self._prepare()
        return self

    def _prepare(self):
        y = self.item_factors.astype(np.float64)
        self.yty = y.T @ y + self.regularization * np.eye(y.shape[1])

    @classmethod
    def from_factors(cls, item_factors, user_factors, regularization, alpha):
        m = cls(factors=item_factors.shape[1], regularization=regularization, alpha=alpha)
        m.item_factors = np.ascontiguousarray(item_factors, dtype=np.float32)
        m.user_factors = np.asarray(user_factors, dtype=np.float32)
        m._prepare()
        return m

    def system(self, liked_items: np.ndarray):
        """The normal-equation matrix A and right-hand side b of one user's least-squares problem."""
        y = self.item_factors[liked_items].astype(np.float64)
        a = self.yty + (self.alpha - 1.0) * (y.T @ y)
        b = self.alpha * y.sum(axis=0)
        return a, b

    def fold_in_user(self, liked_items: np.ndarray) -> np.ndarray:
        """Solve for a user vector from liked items only; item factors stay fixed (no retraining)."""
        if len(liked_items) == 0:
            return np.zeros(self.item_factors.shape[1], dtype=np.float32)
        a, b = self.system(np.asarray(liked_items))
        return np.linalg.solve(a, b).astype(np.float32)

    def fold_in(self, liked: csr_matrix) -> np.ndarray:
        return np.stack([self.fold_in_user(liked.indices[liked.indptr[r]:liked.indptr[r + 1]])
                         for r in range(liked.shape[0])])

    def score(self, liked: csr_matrix) -> np.ndarray:           # fold-in scoring
        return self.fold_in(liked) @ self.item_factors.T

    def score_trained(self, user_rows: np.ndarray) -> np.ndarray:   # trained latent vectors
        return self.user_factors[user_rows] @ self.item_factors.T


def blend(components: dict[str, np.ndarray], weights: dict[str, float]) -> np.ndarray:
    """Weighted sum of per-user z-scored component scores."""
    return sum(w * zscore(components[name]) for name, w in weights.items() if w)


def popularity_fallback(scores: np.ndarray, liked: csr_matrix, pop_scores: np.ndarray) -> np.ndarray:
    """Users with no liked items get popularity scores (all personalised models would otherwise tie at 0)."""
    empty = np.asarray(liked.sum(axis=1)).ravel() == 0
    if empty.any():
        scores = scores.copy()
        scores[empty] = pop_scores[empty]
    return scores
