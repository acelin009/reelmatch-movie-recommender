"""Rebuild the serving artifacts from the raw MovieLens files.

Run:  python -m recsys.build        (about 10 seconds)

Trains on ALL ratings (the offline experiments use splits; the served model uses everything) with the
hyperparameters chosen on the validation split, and writes plain, pickle-free files to artifacts/serving/.
"""
from __future__ import annotations
import hashlib, json, time
from datetime import datetime, timezone
import numpy as np
import pandas as pd
import faiss
from scipy.sparse import save_npz, csr_matrix

from .config import ARTIFACT_DIR, SERVING_DIR, DEFAULT_CHOSEN, SEED
from .data import load_dataset, to_csr
from .metrics import popularity_percentile
from .models import ALS, ItemKNN, ContentProfile


def load_chosen():
    path = ARTIFACT_DIR / "experiments.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))["chosen"], "artifacts/experiments.json"
    print("artifacts/experiments.json not found -> using DEFAULT_CHOSEN from recsys/config.py "
          "(run `python -m recsys.experiment` to re-derive it).")
    return DEFAULT_CHOSEN, "recsys/config.py DEFAULT_CHOSEN"


def main():
    t0 = time.time()
    chosen, source = load_chosen()
    ds = load_dataset()
    liked = to_csr(ds.ratings, ds.n_users, ds.n_items, likes_only=True)
    all_r = csr_matrix((ds.ratings.rating.to_numpy(np.float32), (ds.ratings.u, ds.ratings.i)), shape=(ds.n_users, ds.n_items))
    n_likes = np.asarray(liked.sum(0)).ravel()
    n_rat = np.diff(all_r.tocsc().indptr)
    avg = np.asarray(all_r.sum(0)).ravel() / np.maximum(n_rat, 1)
    pct = popularity_percentile(n_likes)

    als = ALS(**chosen["als"], seed=SEED).fit(liked)
    knn = ItemKNN(chosen["knn_shrink"]).fit(liked)
    feats = ContentProfile.make_features(ds.movies, chosen["content_features"])

    SERVING_DIR.mkdir(parents=True, exist_ok=True)
    catalog = [{"id": int(r.movieId), "title": r.title, "year": None if pd.isna(r.year) else int(r.year),
                "genres": r.genre_list, "n_ratings": int(n_rat[i]), "n_likes": int(n_likes[i]),
                "avg_rating": round(float(avg[i]), 3) if n_rat[i] else None, "pop_pct": round(float(pct[i]), 2)}
               for i, r in enumerate(ds.movies.itertuples())]
    (SERVING_DIR / "catalog.json").write_text(json.dumps(catalog), encoding="utf-8")
    np.savez_compressed(SERVING_DIR / "als.npz", item_factors=als.item_factors, user_factors=als.user_factors,
                        user_ids=ds.user_ids, regularization=np.float64(als.regularization), alpha=np.float64(als.alpha))
    save_npz(SERVING_DIR / "item_knn.npz", knn.sim.tocsr().astype(np.float32))
    save_npz(SERVING_DIR / "content_features.npz", feats.tocsr().astype(np.float32))
    save_npz(SERVING_DIR / "history.npz", all_r.tocsr())            # MovieLens users' ratings (for the v1 endpoint)

    # FAISS: exact inner-product index (ALS ranking) and exact cosine index (similar movies).
    # 9.7k x 32 floats: brute force takes ~0.05 ms, so an approximate index would add error for no gain.
    faiss.write_index(_flat_ip(als.item_factors), str(SERVING_DIR / "items_ip.faiss"))
    unit = als.item_factors / np.maximum(np.linalg.norm(als.item_factors, axis=1, keepdims=True), 1e-9)
    faiss.write_index(_flat_ip(unit.astype(np.float32)), str(SERVING_DIR / "items_cosine.faiss"))

    digest = hashlib.sha256((SERVING_DIR / "als.npz").read_bytes()).hexdigest()[:12]
    manifest = {"built_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"), "chosen": chosen,
                "chosen_from": source, "trained_on": "all ratings (no holdout)", "users": ds.n_users, "movies": ds.n_items,
                "ratings": int(len(ds.ratings)), "likes": int(liked.nnz), "als_sha256_12": digest, "faiss_index": "IndexFlatIP (exact)"}
    (SERVING_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Serving artifacts written to {SERVING_DIR} in {time.time() - t0:.1f}s")


def _flat_ip(vectors):
    index = faiss.IndexFlatIP(vectors.shape[1])
    index.add(np.ascontiguousarray(vectors, dtype=np.float32))
    return index


if __name__ == "__main__":
    main()
