"""Offline experiments: tune on validation, evaluate once on test, plus cold-start / robustness checks.

Run:  python -m recsys.experiment        (writes artifacts/experiments.json and per_user_results.csv)
"""
from __future__ import annotations
import itertools, json, platform, time, sys
from datetime import datetime, timezone
import numpy as np
import pandas as pd
import faiss, implicit, scipy, sklearn

from . import metrics as M
from .config import ARTIFACT_DIR, K, LIKE_THRESHOLD, BUCKETS, SEED
from .data import load_dataset, per_user_split, global_time_split, to_csr
from .models import Popularity, ContentProfile, ItemKNN, ALS, blend, popularity_fallback

LEGACY_ALS = dict(factors=64, regularization=0.1, iterations=20, alpha=10.0, seed=SEED)


def bucket_of(n: int) -> str:
    return next(name for name, lo, hi in BUCKETS if lo <= n <= hi)


class Evaluator:
    """One fixed evaluation setup: the users, their hidden relevant items, and the candidate rule.

    Candidate rule: every catalog movie except those in the user's history frame.
    Relevance: a held-out rating >= 4 stars.  Users: those with >= 1 relevant item.
    """

    def __init__(self, ds, history_frame, target_frame, genre_matrix, item_pop_pct):
        self.ds, self.genres, self.pop_pct = ds, genre_matrix, item_pop_pct
        self.history = to_csr(history_frame, ds.n_users, ds.n_items)          # every rating = "seen"
        self.liked = to_csr(history_frame, ds.n_users, ds.n_items, True)      # likes = model input
        rel = target_frame[target_frame.rating >= LIKE_THRESHOLD].groupby("u")["i"].agg(set).to_dict()
        n_hist = np.diff(self.history.indptr)
        self.users = np.array(sorted(u for u in rel if n_hist[u] > 0))
        self.relevant = [rel[u] for u in self.users]
        self.n_hist = n_hist[self.users]
        self.buckets = np.array([bucket_of(n) for n in self.n_hist])

    def top(self, scores: np.ndarray, rows=None) -> np.ndarray:
        h = self.history[self.users] if rows is None else rows
        return M.top_k_unseen(scores, h, K)

    def per_user(self, top: np.ndarray) -> pd.DataFrame:
        lists = [list(map(int, t)) for t in top]
        return pd.DataFrame({
            "user_idx": self.users, "history_ratings": self.n_hist, "bucket": self.buckets,
            "relevant_items": [len(r) for r in self.relevant],
            "recall": [M.recall_at_k(t, r) for t, r in zip(lists, self.relevant)],
            "precision": [M.precision_at_k(t, r) for t, r in zip(lists, self.relevant)],
            "ndcg": [M.ndcg_at_k(t, r) for t, r in zip(lists, self.relevant)],
            "hit": [M.hit_at_k(t, r) for t, r in zip(lists, self.relevant)],
            "diversity": [M.intra_list_diversity(t, self.genres) for t in lists],
            "pop_pct": [float(self.pop_pct[t].mean()) for t in lists]})

    def summary(self, top: np.ndarray, df: pd.DataFrame | None = None, ci: bool = True) -> dict:
        df = self.per_user(top) if df is None else df
        out = {c: float(df[c].mean()) for c in ("recall", "precision", "ndcg", "hit", "diversity", "pop_pct")}
        out["coverage"] = float(len(np.unique(top)) / self.ds.n_items)
        if ci:
            out["recall_ci95"] = list(M.bootstrap_ci(df.recall.to_numpy()))
        return out

    def run(self, scores: np.ndarray, ci: bool = True):
        top = self.top(scores)
        df = self.per_user(top)
        return self.summary(top, df, ci), df


def build_context(ds):
    movies = ds.movies
    genres = sorted({g for gl in movies.genre_list for g in gl})
    gm = np.zeros((ds.n_items, len(genres)), dtype=np.int8)
    for i, gl in enumerate(movies.genre_list):
        for g in gl:
            gm[i, genres.index(g)] = 1
    return genres, gm


# ----------------------------------------------------------------------------- tuning (validation only)
def tune(ds, ev_val, features, log):
    comps, tuning = {}, {}
    pop = Popularity().fit(ev_val.liked)
    liked_rows = ev_val.liked[ev_val.users]
    pop_scores = pop.score(liked_rows)
    val_rec = lambda s: ev_val.run(popularity_fallback(s, liked_rows, pop_scores), ci=False)[0]
    rec = lambda s: val_rec(s)["recall"]

    tuning["popularity"] = [{"config": {}, "val_recall": rec(pop_scores)}]
    # content variants
    rows = []
    for variant, f in features.items():
        rows.append({"config": {"features": variant}, "val_recall": rec(ContentProfile(f).score(liked_rows))})
    tuning["content"] = sorted(rows, key=lambda r: -r["val_recall"])
    best_content = tuning["content"][0]["config"]["features"]
    log(f"  content best (val): {best_content} {tuning['content'][0]['val_recall']:.4f}")
    # item-kNN
    rows = []
    for shrink in (0, 5, 10, 25, 50, 100):
        rows.append({"config": {"shrink": shrink}, "val_recall": rec(ItemKNN(shrink).fit(ev_val.liked).score(liked_rows))})
    tuning["item_knn"] = sorted(rows, key=lambda r: -r["val_recall"])
    best_knn = tuning["item_knn"][0]["config"]["shrink"]
    log(f"  item-kNN best (val): shrink={best_knn} {tuning['item_knn'][0]['val_recall']:.4f}")
    # ALS grid, averaged over two seeds to reduce seed noise in the choice
    rows = []
    for f, reg, alpha, it in itertools.product((32, 64, 128), (0.01, 0.1, 1.0), (1.0, 10.0, 40.0), (15, 30)):
        rs = []
        for seed in (SEED, SEED + 1):
            m = ALS(f, reg, it, alpha, seed).fit(ev_val.liked)
            rs.append(rec(m.score_trained(ev_val.users)))
        rows.append({"config": dict(factors=f, regularization=reg, alpha=alpha, iterations=it), "val_recall": float(np.mean(rs))})
    tuning["als"] = sorted(rows, key=lambda r: -r["val_recall"])
    best_als = tuning["als"][0]["config"]
    log(f"  ALS best (val): {best_als} {tuning['als'][0]['val_recall']:.4f} ({len(rows)} configs)")
    # hybrid weights on top of the three tuned components
    als = ALS(**best_als, seed=SEED).fit(ev_val.liked)
    comp = {"als": als.score_trained(ev_val.users), "popularity": pop_scores,
            "content": ContentProfile(features[best_content]).score(liked_rows),
            "item_knn": ItemKNN(best_knn).fit(ev_val.liked).score(liked_rows)}
    rows = []
    for wp, wc, wk in itertools.product((0, 0.1, 0.25, 0.5), (0, 0.1, 0.25), (0, 0.25, 0.5, 1.0)):
        w = {"als": 1.0, "popularity": wp, "content": wc, "item_knn": wk}
        rows.append({"config": w, "val_recall": rec(blend(comp, w))})
    tuning["hybrid"] = sorted(rows, key=lambda r: -r["val_recall"])
    best_w = tuning["hybrid"][0]["config"]
    log(f"  hybrid best (val): {best_w} {tuning['hybrid'][0]['val_recall']:.4f}")
    chosen = {"content_features": best_content, "knn_shrink": best_knn, "als": best_als, "hybrid_weights": best_w}
    return chosen, tuning


# ----------------------------------------------------------------------------- final model construction
def fit_models(liked, features, chosen, seed=SEED):
    return {"popularity": Popularity().fit(liked),
            "content": ContentProfile(features[chosen["content_features"]]),
            "item_knn": ItemKNN(chosen["knn_shrink"]).fit(liked),
            "als": ALS(**chosen["als"], seed=seed).fit(liked)}


def score_components(models, liked_rows, user_rows=None):
    """Raw component scores for the given users. ALS uses trained vectors if user_rows is given, else fold-in."""
    als = models["als"].score_trained(user_rows) if user_rows is not None else models["als"].score(liked_rows)
    return {"als": als, "popularity": models["popularity"].score(liked_rows),
            "content": models["content"].score(liked_rows), "item_knn": models["item_knn"].score(liked_rows)}


def all_systems(comp, weights, liked_rows):
    """The named systems compared in every table; personalised ones fall back to popularity for users with no likes."""
    pop = comp["popularity"]
    fb = lambda s: popularity_fallback(s, liked_rows, pop)
    return {"popularity": pop, "content": fb(comp["content"]), "item_knn": fb(comp["item_knn"]),
            "als": fb(comp["als"]), "hybrid": fb(blend(comp, weights))}


# ----------------------------------------------------------------------------- the experiments
def test_stage(ds, trainval, test, features, chosen, genres_m, pop_pct, log):
    ev = Evaluator(ds, trainval, test, genres_m, pop_pct)
    liked_rows = ev.liked[ev.users]
    models = fit_models(ev.liked, features, chosen)
    comp = score_components(models, liked_rows, ev.users)
    systems = all_systems(comp, chosen["hybrid_weights"], liked_rows)
    # extra rows: ALS scored by fold-in (what the live app does) and the unmodified v1 setups
    systems["als_fold_in"] = popularity_fallback(models["als"].score(liked_rows), liked_rows, comp["popularity"])
    v1_content = ContentProfile(features["title_genres"]).score(liked_rows)
    legacy = ALS(**LEGACY_ALS).fit(ev.liked)
    systems["v1_als_untuned"] = legacy.score_trained(ev.users)        # no fallback, exactly like v1
    systems["v1_content"] = v1_content

    results, frames = {}, {}
    for name, s in systems.items():
        results[name], frames[name] = ev.run(s)
        log(f"  {name:15s} recall@10={results[name]['recall']:.4f}  ndcg={results[name]['ndcg']:.4f}")
    by_bucket = {}
    for b, _, _ in BUCKETS:
        mask = ev.buckets == b
        by_bucket[b] = {"users": int(mask.sum()),
                        "recall": {n: float(f.recall[mask].mean()) for n, f in frames.items()},
                        "recall_ci95": {n: list(M.bootstrap_ci(f.recall[mask].to_numpy())) for n, f in frames.items()}}
    diffs = {}
    for a, b in (("hybrid", "als"), ("als", "popularity"), ("hybrid", "popularity"), ("als", "v1_als_untuned"), ("hybrid", "item_knn")):
        d, lo, hi = M.paired_bootstrap_diff(frames[a].recall.to_numpy(), frames[b].recall.to_numpy())
        diffs[f"{a}_minus_{b}"] = {"mean_diff": d, "ci95": [lo, hi]}
    seeds = []
    for seed in range(SEED, SEED + 5):
        m = ALS(**chosen["als"], seed=seed).fit(ev.liked)
        c2 = dict(comp, als=m.score_trained(ev.users))
        seeds.append({"seed": seed, "als": ev.run(popularity_fallback(c2["als"], liked_rows, c2["popularity"]), ci=False)[0]["recall"],
                      "hybrid": ev.run(all_systems(c2, chosen["hybrid_weights"], liked_rows)["hybrid"], ci=False)[0]["recall"]})
    per_user = pd.DataFrame({"user_id": ds.user_ids[ev.users], "history_ratings": ev.n_hist, "bucket": ev.buckets,
                             "relevant_items": frames["als"].relevant_items})
    for n, f in frames.items():
        per_user[f"{n}_recall"] = f.recall.to_numpy()
    zero_like_users = int((np.asarray(ev.liked.sum(1)).ravel()[ev.users] == 0).sum())
    return {"users_evaluated": len(ev.users), "history_ratings": int(ev.history.nnz), "test_ratings": int(len(test)),
            "eval_users_with_no_history_likes": zero_like_users,
            "systems": results, "by_bucket": by_bucket, "paired_differences": diffs, "seed_stability": seeds}, per_user, ev, models


DISCOVERY_LEVELS = {"familiar": 0.25, "balanced": 0.0, "adventurous": -0.5, "off_the_beaten_path": -1.0}


def popularity_tradeoff(ev, models, chosen):
    """Descriptive accuracy-vs-discovery curve: only the popularity weight of the final hybrid changes.
    Nothing is selected from this table; it documents what the app's discovery control does."""
    liked_rows = ev.liked[ev.users]
    comp = score_components(models, liked_rows, ev.users)
    rows = {}
    for name, wp in DISCOVERY_LEVELS.items():
        w = dict(chosen["hybrid_weights"], popularity=wp)
        s, _ = ev.run(popularity_fallback(blend(comp, w), liked_rows, comp["popularity"]))
        rows[name] = {"popularity_weight": wp, **s}
    return rows


def cold_start(ds, trainval, test, features, chosen, genres_m, pop_pct, ev_test, log, ks=(3, 5, 10, 20), n_folds=5):
    """New-user simulation: users are split into folds; a model is trained WITHOUT the fold's users and then
    each held-out user is scored from only their first k ratings (fold-in / profile), then judged on the
    same test likes and candidate rule as the main experiment."""
    rng = np.random.default_rng(SEED)
    fold_of = rng.permutation(ds.n_users) % n_folds
    ordered = trainval.sort_values(["u", "timestamp", "movieId"])
    liked_all = to_csr(trainval, ds.n_users, ds.n_items, True)
    out = {k: {"top": {n: [None] * len(ev_test.users) for n in ("popularity", "content", "item_knn", "als", "hybrid")}} for k in ks}
    eval_pos = {int(u): j for j, u in enumerate(ev_test.users)}
    n_likes = {k: np.zeros(len(ev_test.users)) for k in ks}
    for f in range(n_folds):
        train_users = np.where(fold_of != f)[0]
        fold_eval = [int(u) for u in ev_test.users if fold_of[u] == f]
        models = fit_models(liked_all[train_users], features, chosen)
        for k in ks:
            first_k = ordered.groupby("u").head(k)
            h = to_csr(first_k[first_k.u.isin(fold_eval)], ds.n_users, ds.n_items, True)[fold_eval]
            comp = score_components(models, h)                                # fold-in, no trained vectors
            systems = all_systems(comp, chosen["hybrid_weights"], h)
            top = {n: ev_test.top(s, ev_test.history[fold_eval]) for n, s in systems.items()}
            for n, t in top.items():
                for u, row in zip(fold_eval, t):
                    out[k]["top"][n][eval_pos[u]] = row
            for u, c in zip(fold_eval, np.asarray(h.sum(1)).ravel()):
                n_likes[k][eval_pos[u]] = c
    res = {}
    for k in ks:
        res[str(k)] = {"users": len(ev_test.users), "users_with_a_like_in_first_k": int((n_likes[k] > 0).sum()),
                       "mean_likes_in_first_k": float(n_likes[k].mean()), "systems": {}}
        for n, rows in out[k]["top"].items():
            top = np.stack(rows)
            df = ev_test.per_user(top)
            res[str(k)]["systems"][n] = ev_test.summary(top, df)
        log(f"  k={k:2d} " + "  ".join(f"{n}={v['recall']:.4f}" for n, v in res[str(k)]["systems"].items()))
    return res


def global_split_check(ds, features, chosen, genres_m, log):
    tr, va, te = global_time_split(ds.ratings)
    trv = pd.concat([tr, va])
    pop_pct = M.popularity_percentile(np.asarray(to_csr(trv, ds.n_users, ds.n_items, True).sum(0)).ravel())
    ev = Evaluator(ds, trv, te, genres_m, pop_pct)
    liked_rows = ev.liked[ev.users]
    models = fit_models(ev.liked, features, chosen)
    comp = score_components(models, liked_rows, ev.users)
    systems = all_systems(comp, chosen["hybrid_weights"], liked_rows)
    res = {n: ev.run(s)[0] for n, s in systems.items()}
    cut = datetime.fromtimestamp(float(te.timestamp.min()), timezone.utc).strftime("%Y-%m-%d")
    log("  global split: " + "  ".join(f"{n}={v['recall']:.4f}" for n, v in res.items()))
    # How many hidden likes are of movies that no training user liked at all (unreachable for collaborative filtering)?
    train_likes = np.asarray(ev.liked.sum(0)).ravel()
    tl = te[te.rating >= LIKE_THRESHOLD]
    return {"test_cutoff_date_utc": cut, "users_evaluated": len(ev.users), "train_ratings": int(len(trv)), "test_ratings": int(len(te)),
            "share_of_test_likes_on_movies_with_zero_training_likes": float((train_likes[tl.i.to_numpy()] == 0).mean()),
            "systems": res}


def faiss_check(item_factors, user_vectors, history, log, n_time=300):
    d = item_factors.shape[1]
    flat = faiss.IndexFlatIP(d); flat.add(item_factors)
    hnsw = faiss.IndexHNSWFlat(d, 32, faiss.METRIC_INNER_PRODUCT)
    hnsw.hnsw.efConstruction = 200; hnsw.add(item_factors); hnsw.hnsw.efSearch = 64
    dense = user_vectors @ item_factors.T
    agree_flat, agree_hnsw = [], []
    for r in range(len(user_vectors)):
        seen = set(history.indices[history.indptr[r]:history.indptr[r + 1]].tolist())
        want = M.top_k_unseen(dense[r:r + 1], history[r], K)[0].tolist()
        q = np.ascontiguousarray(user_vectors[r:r + 1], dtype=np.float32)
        for index, acc in ((flat, agree_flat), (hnsw, agree_hnsw)):
            _, ids = index.search(q, K + len(seen))
            got = [int(i) for i in ids[0] if i >= 0 and i not in seen][:K]
            acc.append(len(set(got) & set(want)) / K)
    timing = {}
    qs = np.ascontiguousarray(user_vectors[:n_time], dtype=np.float32)
    for name, index, kk in (("flat_top10", flat, K), ("flat_full_catalog_v1", flat, len(item_factors)), ("hnsw_top10", hnsw, K)):
        samples = []
        for r in range(len(qs)):
            t0 = time.perf_counter(); index.search(qs[r:r + 1], kk); samples.append((time.perf_counter() - t0) * 1000)
        timing[name] = {"p50_ms": float(np.percentile(samples, 50)), "p95_ms": float(np.percentile(samples, 95))}
    res = {"items": len(item_factors), "dims": d, "queries": len(user_vectors),
           "flat_top10_identical_to_numpy": float(np.mean(agree_flat)), "hnsw_top10_overlap_with_exact": float(np.mean(agree_hnsw)),
           "search_only_latency_ms": timing, "note": "Latency is the FAISS call alone (single query, 1 CPU thread), not an HTTP request."}
    log(f"  FAISS: flat==numpy {res['flat_top10_identical_to_numpy']:.4f}, HNSW overlap {res['hnsw_top10_overlap_with_exact']:.4f}, {timing}")
    return res


def main():
    t0 = time.time()
    log = lambda s: print(s, flush=True)
    ds = load_dataset()
    genres, genres_m = build_context(ds)
    features = {v: ContentProfile.make_features(ds.movies, v) for v in ("title_genres", "genres", "genres_decade")}
    train, val, test = per_user_split(ds.ratings)
    trainval = pd.concat([train, val])
    log(f"Split: train={len(train)} val={len(val)} test={len(test)}")

    log("[1/6] Tuning on the validation split (train -> validate). The test split is not touched.")
    pop_pct_train = M.popularity_percentile(np.asarray(to_csr(train, ds.n_users, ds.n_items, True).sum(0)).ravel())
    ev_val = Evaluator(ds, train, val, genres_m, pop_pct_train)
    chosen, tuning = tune(ds, ev_val, features, log)

    log("[2/6] Final evaluation on the test split (fit on train+val).")
    pop_pct = M.popularity_percentile(np.asarray(to_csr(trainval, ds.n_users, ds.n_items, True).sum(0)).ravel())
    test_res, per_user, ev, models = test_stage(ds, trainval, test, features, chosen, genres_m, pop_pct, log)

    trade = popularity_tradeoff(ev, models, chosen)
    for n, v in trade.items():
        log(f"  discovery {n:20s} recall={v['recall']:.4f} coverage={v['coverage']:.3f} pop_pct={v['pop_pct']:.1f} div={v['diversity']:.3f}")
    log("[3/6] Cold-start simulation (held-out users scored from their first k ratings).")
    cold = cold_start(ds, trainval, test, features, chosen, genres_m, pop_pct, ev, log)

    log("[4/6] Sensitivity: one global time cutoff instead of per-user cutoffs (no re-tuning).")
    glob = global_split_check(ds, features, chosen, genres_m, log)

    log("[5/6] FAISS exact vs approximate.")
    fa = faiss_check(models["als"].item_factors, models["als"].user_factors[ev.users], ev.history[ev.users], log)

    log("[6/6] Writing artifacts.")
    ARTIFACT_DIR.mkdir(exist_ok=True)
    per_user.to_csv(ARTIFACT_DIR / "per_user_results.csv", index=False)
    out = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "runtime_seconds": round(time.time() - t0, 1),
        "environment": {"python": platform.python_version(), "platform": platform.platform(), "numpy": np.__version__,
                        "scipy": scipy.__version__, "scikit_learn": sklearn.__version__, "implicit": implicit.__version__,
                        "faiss": faiss.__version__, "cpu_threads_used": 1},
        "dataset": {"name": "MovieLens ml-latest-small (GroupLens)", "users": ds.n_users, "movies": ds.n_items,
                    "ratings": int(len(ds.ratings))},
        "protocol": {"k": K, "like_threshold": LIKE_THRESHOLD,
                     "split": "Per user, chronological: oldest ~60% train, next ~20% validation, newest ~20% test (ceil(0.2n) each). Ties in timestamp broken by movieId.",
                     "tuning": "All hyperparameters and hybrid weights were chosen by validation Recall@10 (fit on train, score validation). The test split was used for one final evaluation (fit on train+validation).",
                     "candidates": "Every catalog movie except those the user rated in the history (any star rating).",
                     "relevance": "A held-out rating >= 4 stars. Users with no relevant held-out movie are excluded.",
                     "metrics": {
                         "recall@10": "hits in top 10 / number of relevant held-out movies, averaged over users (macro). Capped at 10/|relevant| for users with many relevant movies.",
                         "precision@10": "hits in top 10 / 10, macro-averaged.",
                         "ndcg@10": "Binary-relevance NDCG with 1/log2(rank+1) gains, normalised by the best possible list.",
                         "hit_rate@10": "Share of users with at least one hit in the top 10.",
                         "coverage@10": "Distinct movies recommended to any evaluation user / catalog size.",
                         "intra_list_diversity": "Mean pairwise (1 - Jaccard) genre distance within each user's top 10, then averaged over users.",
                         "popularity_percentile": "Mean percentile (0-100) of recommended movies' training-like counts. 100 = most popular; lower means less popularity-biased.",
                         "recall_ci95": "95% percentile bootstrap over users (2000 resamples)."},
                     "caveats": ["Per-user chronological splits still let a user's test period overlap in calendar time with other users' training ratings (mild time leakage). See global_time_split.",
                                 "MovieLens small is a development dataset; 610 users is a small sample, so differences of ~1 point are often within noise.",
                                 "Offline accuracy on past ratings is not the same as users enjoying recommendations.",
                                 "Movie metadata (title/genres) for the whole catalog is visible to content features; no ratings leak through it."]},
        "split_sizes": {"train": int(len(train)), "validation": int(len(val)), "test": int(len(test)),
                        "validation_eval_users": len(ev_val.users), "test_eval_users": len(ev.users)},
        "chosen": chosen, "tuning": tuning,
        "test": test_res, "discovery_tradeoff": trade, "cold_start": cold, "global_time_split": glob, "faiss": fa,
    }
    (ARTIFACT_DIR / "experiments.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    log(f"Done in {time.time() - t0:.0f}s -> artifacts/experiments.json")


if __name__ == "__main__":
    main()
