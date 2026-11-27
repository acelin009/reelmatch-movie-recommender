"""The online recommendation engine used by the API. Loads plain files from artifacts/serving/ (no pickles).

How a recommendation is made for a user (existing or brand new), without retraining:
  1. Their liked movies (rating >= 4) are the only input.
  2. ALS fold-in: solve one small least-squares problem for the user's vector with the movie vectors frozen.
  3. Item-kNN and TF-IDF content scores are summed from the liked movies.
  4. The z-scored signals are blended with the weights picked on the validation split.
  5. Movies the user has rated (any stars) are removed.
"""
from __future__ import annotations
import json
from collections import Counter
from pathlib import Path
import faiss
import numpy as np
from scipy.sparse import load_npz

from .config import SERVING_DIR, LIKE_THRESHOLD, DISCOVERY_LEVELS, MIN_LIKES_FOR_SIMILAR
from .models import ALS

SIGNAL_LABELS = {"als": "Taste match (ALS vectors)", "item_knn": "Rated like movies you liked (item-item)",
                 "content": "Title & genre similarity", "popularity": "Popularity"}


class ServiceError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class RecommenderService:
    def __init__(self, directory: Path = SERVING_DIR):
        d = Path(directory)
        if not (d / "manifest.json").exists():
            raise FileNotFoundError(f"Serving artifacts not found in {d}. Run: python -m recsys.build")
        self.manifest = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
        self.catalog = json.loads((d / "catalog.json").read_text(encoding="utf-8"))
        self.id_to_idx = {m["id"]: i for i, m in enumerate(self.catalog)}
        z = np.load(d / "als.npz")
        self.user_ids = z["user_ids"]
        self.user_row = {int(u): i for i, u in enumerate(self.user_ids)}
        self.als = ALS.from_factors(z["item_factors"], z["user_factors"], float(z["regularization"]), float(z["alpha"]))
        self.sim = load_npz(d / "item_knn.npz").tocsr()
        self.features = load_npz(d / "content_features.npz").tocsr()
        self.history = load_npz(d / "history.npz").tocsr()
        self.index_ip = faiss.read_index(str(d / "items_ip.faiss"))
        self.index_cos = faiss.read_index(str(d / "items_cosine.faiss"))
        self.weights = self.manifest["chosen"]["hybrid_weights"]
        self.n = len(self.catalog)
        self.counts = np.array([m["n_likes"] for m in self.catalog], dtype=np.float64)
        self.genres = sorted({g for m in self.catalog for g in m["genres"]})
        self.genre_idx = {g: np.array([g in m["genres"] for m in self.catalog]) for g in self.genres}
        self._titles = [m["title"].lower() for m in self.catalog]
        ratings = np.array([m["avg_rating"] or 0 for m in self.catalog])
        v = np.array([m["n_ratings"] for m in self.catalog], dtype=float)
        c = ratings[v > 0].mean()
        self.bayes = (v / (v + 20)) * ratings + (20 / (v + 20)) * c     # damped average rating

    # ------------------------------------------------------------------ catalog
    def movie(self, movie_id: int) -> dict:
        i = self.id_to_idx.get(movie_id)
        if i is None:
            raise ServiceError(f"Movie {movie_id} not found", 404)
        return dict(self.catalog[i])

    def _check_genre(self, genre):
        if genre and genre not in self.genre_idx:
            raise ServiceError(f"Unknown genre '{genre}'", 422)

    def search(self, q: str = "", genre: str | None = None, sort: str = "popular", limit: int = 24, offset: int = 0) -> dict:
        self._check_genre(genre)
        mask = np.ones(self.n, dtype=bool)
        tokens = [t for t in q.lower().split() if t]
        if tokens:
            mask &= np.array([all(t in title for t in tokens) for title in self._titles])
        if genre:
            mask &= self.genre_idx[genre]
        idx = np.where(mask)[0]
        if sort == "rating":
            key = -self.bayes[idx]
        elif sort == "year":
            key = -np.array([self.catalog[i]["year"] or 0 for i in idx], dtype=float)
        elif sort == "title":
            key = np.array([self._titles[i] for i in idx])
        elif sort == "popular":
            key = -self.counts[idx]
        else:
            raise ServiceError("sort must be one of popular, rating, year, title", 422)
        order = idx[np.argsort(key, kind="stable")]
        if tokens and sort == "popular":      # title-prefix matches first
            first = tokens[0]
            order = np.array(sorted(order, key=lambda i: (not self._titles[i].startswith(first), -self.counts[i])), dtype=int)
        page = order[offset:offset + limit]
        return {"total": int(len(order)), "offset": offset, "limit": limit, "items": [dict(self.catalog[i]) for i in page]}

    def similar(self, movie_id: int, limit: int = 12) -> dict:
        i = self.id_to_idx.get(movie_id)
        if i is None:
            raise ServiceError(f"Movie {movie_id} not found", 404)
        if self.catalog[i]["n_likes"] < MIN_LIKES_FOR_SIMILAR:
            return {"movie_id": movie_id, "reliable": False, "items": [],
                    "note": f"Only {self.catalog[i]['n_likes']} MovieLens users liked this movie, too few to place it reliably in the model."}
        v = self.als.item_factors[i:i + 1]
        v = v / max(np.linalg.norm(v), 1e-9)
        sims, ids = self.index_cos.search(np.ascontiguousarray(v, dtype=np.float32), 80)
        out = []
        for s, j in zip(sims[0], ids[0]):
            if j < 0 or j == i or self.catalog[j]["n_likes"] < MIN_LIKES_FOR_SIMILAR:
                continue
            out.append({**self.catalog[j], "similarity": round(float(s), 4)})
            if len(out) == limit:
                break
        return {"movie_id": movie_id, "reliable": True, "metric": "cosine similarity of ALS movie vectors (exact FAISS search)", "items": out}

    # ------------------------------------------------------------------ recommendations
    def _weights(self, model: str, discovery: str) -> dict:
        if model == "als":
            return {"als": 1.0}
        if model == "popularity":
            return {"popularity": 1.0}
        if model == "hybrid":
            if discovery not in DISCOVERY_LEVELS:
                raise ServiceError(f"discovery must be one of {list(DISCOVERY_LEVELS)}", 422)
            return {**self.weights, "popularity": DISCOVERY_LEVELS[discovery]}
        raise ServiceError("model must be one of hybrid, als, popularity", 422)

    def _components(self, liked: np.ndarray, names) -> dict:
        out = {}
        if "als" in names:
            out["als"] = self.als.fold_in_user(liked) @ self.als.item_factors.T
        if "item_knn" in names:
            out["item_knn"] = np.asarray(self.sim[liked].sum(axis=0)).ravel()
        if "content" in names:
            profile = np.asarray(self.features[liked].sum(axis=0)).ravel()
            out["content"] = self.features @ profile
        if "popularity" in names:
            out["popularity"] = self.counts
        return out

    def recommend(self, ratings: dict[int, float], model: str = "hybrid", discovery: str = "familiar",
                  limit: int = 10, genre: str | None = None, explain: bool = True) -> dict:
        """`ratings` maps MovieLens movieId -> stars. Pure function of its inputs (no state is changed)."""
        self._check_genre(genre)
        rated = np.array(sorted(self.id_to_idx[m] for m in ratings if m in self.id_to_idx), dtype=int)
        liked = np.array(sorted(self.id_to_idx[m] for m, r in ratings.items() if m in self.id_to_idx and r >= LIKE_THRESHOLD), dtype=int)
        weights = self._weights(model, discovery)       # validates model/discovery even for cold users
        method = model
        if len(liked) == 0:
            method, weights = "popularity_fallback", {"popularity": 1.0}
        comps = self._components(liked, weights)
        stats = {n: (c.mean(), c.std() if c.std() > 1e-12 else 1.0) for n, c in comps.items()}
        total = sum(w * (comps[n] - stats[n][0]) / stats[n][1] for n, w in weights.items())
        retrieval = "dense_blend"
        if method == "als" and not genre:            # pure ALS ranking is served straight from the FAISS index
            q = np.ascontiguousarray(self.als.fold_in_user(liked)[None, :], dtype=np.float32)
            _, ids = self.index_ip.search(q, limit + len(rated))
            seen = set(rated.tolist())
            top = [int(i) for i in ids[0] if i >= 0 and i not in seen][:limit]
            retrieval = "faiss_flat_ip"
        else:
            s = total.copy()
            s[rated] = -np.inf
            if genre:
                s[~self.genre_idx[genre]] = -np.inf
            cand = np.argpartition(-s, min(limit, self.n - 1))[:limit]
            top = [int(i) for i in cand[np.argsort(-s[cand], kind="stable")] if np.isfinite(s[i])]
        recs = []
        details = self._explain(liked, top, comps, weights, stats, total) if explain and len(top) else [None] * len(top)
        for rank, (i, ex) in enumerate(zip(top, details), 1):
            item = {**self.catalog[i], "rank": rank, "score": round(float(total[i]), 4)}
            if ex:
                item["explanation"] = ex
            recs.append(item)
        n_l = len(liked)
        return {"method": method, "retrieval": retrieval, "weights": weights,
                "profile": {"rated": int(len(rated)), "liked": int(n_l),
                            "strength": "none" if n_l == 0 else "starting" if n_l < 3 else "growing" if n_l < 10 else "solid"},
                "update_note": "Recomputed from your ratings on every request (ALS fold-in with frozen movie vectors). "
                               "The model itself is not retrained; new ratings do not change other users' recommendations.",
                "recommendations": recs}

    def _explain(self, liked, top, comps, weights, stats, total):
        if len(liked) == 0:
            return [{"model_based": None, "heuristic": None,
                     "summary": "No liked movies yet, so this is simply the most-liked movies in MovieLens."} for _ in top]
        top_a = np.array(top)
        contrib = np.zeros((len(liked), len(top)))       # exact per-liked-movie share of each blended score
        if "als" in weights:
            a, _ = self.als.system(liked)
            z = np.linalg.solve(a, self.als.item_factors[top_a].astype(np.float64).T)
            contrib += weights["als"] * self.als.alpha * (self.als.item_factors[liked].astype(np.float64) @ z) / stats["als"][1]
        if "item_knn" in weights:
            contrib += weights["item_knn"] * self.sim[top_a][:, liked].toarray().T / stats["item_knn"][1]
        if "content" in weights:
            contrib += weights["content"] * (self.features[liked] @ self.features[top_a].T).toarray() / stats["content"][1]
        liked_genres = [set(self.catalog[j]["genres"]) for j in liked]
        out = []
        for col, i in enumerate(top):
            pos = np.clip(contrib[:, col], 0, None)
            order = np.argsort(-pos)[:3]
            tot = pos.sum()
            because = [{"movie_id": self.catalog[liked[r]]["id"], "title": self.catalog[liked[r]]["title"],
                        "share": round(float(pos[r] / tot), 3)} for r in order if pos[r] > 0 and tot > 0]
            signals = [{"name": n, "label": SIGNAL_LABELS[n], "weight": w,
                        "contribution": round(float(w * (comps[n][i] - stats[n][0]) / stats[n][1]), 3)} for n, w in weights.items()]
            g = Counter(x for gs in liked_genres for x in gs if x in self.catalog[i]["genres"])
            shared = [x for x, _ in g.most_common(3)]
            n_share = sum(1 for gs in liked_genres if gs & set(shared))
            out.append({
                "model_based": {"source": "ranking_model",
                                "description": "Exact split of this movie's blended score across your liked movies (ALS, item-kNN and content parts).",
                                "because": because, "signals": signals},
                "heuristic": {"source": "genre_overlap", "genres": shared, "liked_movies_sharing": n_share,
                              "description": "Simple genre match computed separately; it is not what the model used to rank."} if shared else None})
        return out

    def recommend_known_user(self, user_id: int, limit: int = 10) -> dict:
        """Original v1 behaviour: trained ALS vector for a MovieLens user, FAISS exact search, seen movies removed."""
        row = self.user_row.get(user_id)
        if row is None:
            ids = np.argsort(-self.counts, kind="stable")
            method, seen = "popular_fallback", set()
        else:
            seen = set(self.history[row].indices.tolist())
            q = np.ascontiguousarray(self.als.user_factors[row:row + 1], dtype=np.float32)
            _, ids = self.index_ip.search(q, limit + len(seen))
            ids, method = ids[0], "als"
        sel = [int(i) for i in ids if i >= 0 and i not in seen][:limit]
        return {"user_id": user_id, "method": method,
                "recommendations": [{"movie_id": self.catalog[i]["id"], "title": self.catalog[i]["title"],
                                     "genres": "|".join(self.catalog[i]["genres"]) or "(no genres listed)"} for i in sel]}
