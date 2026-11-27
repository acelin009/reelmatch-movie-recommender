"""Train and evaluate two recommenders using a per-user chronological split."""
import json
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix
from sklearn.feature_extraction.text import TfidfVectorizer
from implicit.als import AlternatingLeastSquares
import faiss
import joblib

K = 10
LIKE = 4.0


def split_ratings(ratings):
    # Keep the last 20% of all ratings for each user, not just their likes.
    ratings = ratings.sort_values(["userId", "timestamp", "movieId"]).copy()
    positions = ratings.groupby("userId").cumcount()
    counts = ratings.groupby("userId")["movieId"].transform("size")
    test_size = np.maximum(1, np.ceil(counts * 0.2).astype(int))
    mask = positions >= counts - test_size
    return ratings.loc[~mask], ratings.loc[mask]


def ranked(scores, seen, k=K):
    scores = np.asarray(scores, dtype=float).copy().ravel()
    scores[list(seen)] = -np.inf
    order = np.argsort(-scores, kind="stable")
    return [int(i) for i in order if np.isfinite(scores[i])][:k]


def main():
    movies = pd.read_csv("data/movies.csv").sort_values("movieId").reset_index(drop=True)
    ratings = pd.read_csv("data/ratings.csv")
    ratings = ratings[ratings.movieId.isin(movies.movieId)].copy()
    train, test = split_ratings(ratings)
    users = sorted(ratings.userId.unique().tolist())
    user_to_idx = {int(v): i for i, v in enumerate(users)}
    item_to_idx = {int(v): i for i, v in enumerate(movies.movieId)}
    train = train.copy()
    test = test.copy()
    for frame in (train, test):
        frame["u"] = frame.userId.map(user_to_idx)
        frame["i"] = frame.movieId.map(item_to_idx)
    positives = train[train.rating >= LIKE]
    matrix = csr_matrix((np.ones(len(positives), dtype=np.float32),
                        (positives.u, positives.i)), shape=(len(users), len(movies)))
    # Explicit ratings become binary implicit positives. Unobserved != disliked.
    model = AlternatingLeastSquares(factors=64, regularization=0.1, iterations=20,
                                    alpha=10, random_state=42, num_threads=1)
    model.fit(matrix, show_progress=True)
    item_vectors = np.ascontiguousarray(model.item_factors, dtype=np.float32)
    index = faiss.IndexFlatIP(item_vectors.shape[1])
    index.add(item_vectors)

    # Metadata is available for the full catalog; preferences use training likes only.
    text = movies.title.fillna("") + " " + movies.genres.fillna("").str.replace("|", " ", regex=False)
    features = TfidfVectorizer(stop_words="english", ngram_range=(1, 2)).fit_transform(text)
    profiles = matrix @ features
    seen_by_user = train.groupby("u")["i"].agg(list).to_dict()
    targets = test[test.rating >= LIKE].groupby("u")["i"].agg(set).to_dict()
    train_counts = train.groupby("u").size().to_dict()
    popularity = np.asarray(matrix.sum(axis=0)).ravel()

    # Search the full catalog, then filter seen movies; exact FlatIP preserves ALS ranking.
    records = []
    for u, relevant in targets.items():
        seen = set(seen_by_user.get(u, []))
        _, ids = index.search(np.ascontiguousarray(model.user_factors[u:u+1], dtype=np.float32), len(movies))
        als_top = [int(i) for i in ids[0] if i >= 0 and i not in seen][:K]
        content_scores = (profiles[u] @ features.T).toarray().ravel()
        content_top = ranked(content_scores, seen)
        n = train_counts.get(u, 0)
        records.append({"user_id": int(users[u]), "training_ratings": int(n),
                        "bucket": "1-20" if n <= 20 else "21-50" if n <= 50 else "51+",
                        "test_likes": len(relevant),
                        "als_recall": len(set(als_top) & relevant) / len(relevant),
                        "content_recall": len(set(content_top) & relevant) / len(relevant)})
    if not records:
        raise ValueError("No users have a relevant test item; check the dataset.")
    results = pd.DataFrame(records)
    artifacts = Path("artifacts")
    artifacts.mkdir(exist_ok=True)
    results.to_csv(artifacts / "per_user_results.csv", index=False)
    summary = {"definition": "Macro-average recall@10 among users with at least one test rating >= 4; chronological last 20% of all ratings held out per user.",
               "users_evaluated": len(results), "train_ratings": len(train), "test_ratings": len(test),
               "overall": {"als": float(results.als_recall.mean()), "content": float(results.content_recall.mean())},
               "by_training_ratings": {str(bucket): {"users": len(group), "als": float(group.als_recall.mean()),
                                                        "content": float(group.content_recall.mean())}
                                       for bucket, group in results.groupby("bucket")}}
    (artifacts / "metrics.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    joblib.dump({"users": user_to_idx, "movies": movies.to_dict("records"),
                 "user_factors": np.asarray(model.user_factors, dtype=np.float32),
                 "seen": seen_by_user, "popularity": popularity}, artifacts / "service.joblib")
    faiss.write_index(index, str(artifacts / "items.faiss"))
    print(json.dumps(summary, indent=2))
    print("Saved models and evaluation in artifacts/.")


if __name__ == "__main__":
    main()
