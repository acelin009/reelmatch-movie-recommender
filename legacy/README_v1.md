# Movie Recommender: a data science portfolio project

Build a recommender that suggests movies from a user's past ratings, compare two approaches, and expose recommendations through an API. This is a starter project: run it, understand it, and improve it before putting results on your résumé.

## What you'll build

1. Turn MovieLens ratings of 4 or 5 stars into positive feedback and train an implicit-feedback ALS model.
2. Build a content baseline using TF-IDF features from movie titles and genres.
3. Hold out the most recent 20% of each user's ratings and compare **macro Recall@10** on held-out movies rated at least 4 stars. Exclude movies the user rated in training.
4. Break results down by the number of training ratings and use FAISS to serve the top 10 ALS recommendations through FastAPI.
5. Measure local HTTP latency and document the outcome.

## Get started on Windows

Install Python 3.11 or 3.12 if necessary. Open PowerShell in this folder and run:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python download_data.py
python train.py
```

If PowerShell blocks activation, use `.\.venv\Scripts\python.exe` instead of `python` for each command; no activation is required. If Python 3.12 is unavailable, use `py -3.11 -m venv .venv`. Installing the libraries and downloading data requires an internet connection. The download is provided by [GroupLens](https://grouplens.org/datasets/movielens/); review `data/README.txt` for dataset terms.

Training writes `artifacts/metrics.json` and `artifacts/per_user_results.csv` along with the service files. Open the JSON to see your real numbers. Results can take a few minutes depending on your computer.

Start the API:

```powershell
python -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Open [interactive API docs](http://127.0.0.1:8000/docs), or visit [recommendations for user 1](http://127.0.0.1:8000/recommendations/1). Use an unfamiliar positive user ID to see the popularity fallback. Open a second PowerShell window in this folder and measure local latency:

```powershell
.\.venv\Scripts\python.exe benchmark.py --requests 100
```

The benchmark sends five warm-up requests, then reports p50 and p95 for 100 sequential HTTP requests. Record your computer, software versions, request count, and the result. It is not a production load test.

## How the comparison works

- **Recall@10** for a user is the number of held-out liked movies in their top 10 divided by all their held-out liked movies. The reported score is the mean across users with at least one held-out like. Both models use the same users and movie catalog.
- The ALS model learns user and item vectors from training likes. FAISS `IndexFlatIP` ranks the item vectors by inner product. This index is exact, not approximate. The API filters out movies rated in the training history.
- The content baseline sums the TF-IDF vectors of the movies each user liked in training, then ranks movies against that profile.
- The user buckets are based on **all** training ratings, including lower ratings. MovieLens small users have at least 20 ratings overall, so these are relatively sparse existing users, not true new users.
- Unknown users get movies ranked by the count of training likes. The fallback is not included in the ALS vs content evaluation.
- The split is chronological per user, not a single global time cutoff, so another user's training data may be later than a given user's test period. Full catalog metadata is used and test items without training likes remain candidates. This is a useful first offline experiment, not a simulation of a globally time-correct production deployment.
- The API uses a saved snapshot. It returns recommendations on request but does **not** incorporate new ratings in real time; retraining is required. Do not claim online learning or deployed production scale.

## Turn this into a strong portfolio piece

1. Run the experiment and report the two scores and user counts in a short results table. Explain which model works best and where it struggles.
2. Create a global chronological split, then compare the result with the per-user split. Explain catalog availability and cold-start users.
3. Add a popularity baseline and precision@10; evaluate cold-start and sparse users separately.
4. Add a small interface and a mechanism to submit ratings, then document when and how models update.
5. Add tests, package reproducible dependencies, and deploy a demo if you want to share one. Track p50/p95 latency with the same benchmark setup.

Use a résumé bullet only after the work is complete, replacing the placeholders with **your measured results**:

> Built a movie recommendation API using implicit ALS, TF-IDF, FAISS, and FastAPI; evaluated Recall@10 on a chronological MovieLens holdout and measured p95 request latency of [measured value] ms.

Be ready to explain the split, the metric, and why a good offline result does not guarantee that people will enjoy the recommendations.
