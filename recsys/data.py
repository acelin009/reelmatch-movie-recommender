"""Loading MovieLens and the three splitting protocols used in the experiments."""
from __future__ import annotations
import re
from dataclasses import dataclass
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix

from .config import DATA_DIR, LIKE_THRESHOLD, VAL_FRAC, TEST_FRAC

_YEAR = re.compile(r"\((\d{4})\)\s*$")


@dataclass
class Dataset:
    movies: pd.DataFrame        # one row per movie, sorted by movieId; row number == item index
    ratings: pd.DataFrame       # userId, movieId, rating, timestamp, u, i
    user_ids: np.ndarray        # user index -> MovieLens userId
    movie_ids: np.ndarray       # item index -> MovieLens movieId

    @property
    def n_users(self) -> int:
        return len(self.user_ids)

    @property
    def n_items(self) -> int:
        return len(self.movie_ids)


def load_movies(data_dir: Path = DATA_DIR) -> pd.DataFrame:
    movies = pd.read_csv(Path(data_dir) / "movies.csv").sort_values("movieId").reset_index(drop=True)
    movies["year"] = movies.title.str.extract(_YEAR)[0].astype("float").astype("Int64")
    movies["genre_list"] = movies.genres.apply(
        lambda g: [] if g == "(no genres listed)" else str(g).split("|"))
    return movies


def load_dataset(data_dir: Path = DATA_DIR) -> Dataset:
    movies = load_movies(data_dir)
    ratings = pd.read_csv(Path(data_dir) / "ratings.csv")
    ratings = ratings[ratings.movieId.isin(movies.movieId)].copy()
    user_ids = np.array(sorted(ratings.userId.unique()), dtype=np.int64)
    u_map = {int(v): i for i, v in enumerate(user_ids)}
    i_map = {int(v): i for i, v in enumerate(movies.movieId)}
    ratings["u"] = ratings.userId.map(u_map).astype(np.int64)
    ratings["i"] = ratings.movieId.map(i_map).astype(np.int64)
    return Dataset(movies, ratings.reset_index(drop=True), user_ids, movies.movieId.to_numpy(np.int64))


def per_user_split(ratings: pd.DataFrame, val_frac: float = VAL_FRAC, test_frac: float = TEST_FRAC):
    """Per-user chronological split: oldest ~60% train, next ~20% validation, newest ~20% test.

    test = last ceil(0.2*n) ratings (identical to the v1 holdout, so train+val == v1's train).
    Ties in timestamp are broken by movieId so the split is deterministic.
    """
    r = ratings.sort_values(["u", "timestamp", "movieId"]).copy()
    pos = r.groupby("u").cumcount().to_numpy()
    n = r.groupby("u")["movieId"].transform("size").to_numpy()
    test_n = np.maximum(1, np.ceil(n * test_frac)).astype(int)
    val_n = np.maximum(1, np.ceil(n * val_frac)).astype(int)
    val_n = np.minimum(val_n, np.maximum(0, n - test_n - 1))   # always leave >=1 training rating
    is_test = pos >= n - test_n
    is_val = (pos >= n - test_n - val_n) & ~is_test
    return r[~is_test & ~is_val], r[is_val], r[is_test]


def global_time_split(ratings: pd.DataFrame, val_q: float = 0.6, test_q: float = 0.8):
    """Single global cutoffs: oldest 60% of ratings train, next 20% validation, newest 20% test."""
    t_val, t_test = np.quantile(ratings.timestamp, [val_q, test_q])
    return (ratings[ratings.timestamp < t_val], ratings[(ratings.timestamp >= t_val) & (ratings.timestamp < t_test)],
            ratings[ratings.timestamp >= t_test])


def to_csr(frame: pd.DataFrame, n_users: int, n_items: int, likes_only: bool = False) -> csr_matrix:
    if likes_only:
        frame = frame[frame.rating >= LIKE_THRESHOLD]
    m = csr_matrix((np.ones(len(frame), dtype=np.float32), (frame.u.to_numpy(), frame.i.to_numpy())),
                   shape=(n_users, n_items))
    m.sum_duplicates()
    m.data[:] = 1.0
    return m
