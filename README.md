# Reelmatch: Movie Discovery and Recommendation

Reelmatch is a movie discovery app that combines a React interface with a Python recommendation service. Rate movies to receive updated suggestions, explore the catalog, and inspect the evaluation behind the models in the Model Lab.

The project uses the [MovieLens latest-small dataset](https://grouplens.org/datasets/movielens/latest/) and compares collaborative filtering with content-based and popularity baselines. Movie posters are generated from titles and genres by default, so the basic experience needs no external API key.

## Features

- **Discover:** get a personalized list, explore genres, search the catalog, and see movie details.
- **Rate and refine:** create a local demo profile and rate movies; recommendations update without a full retrain.
- **Understand recommendations:** inspect score contributions and separately labeled genre-based explanations.
- **Explore the model:** compare offline results, rating-history groups, latency, and ranking tradeoffs in the Model Lab.
- **Cold-start support:** users with no liked movies receive a popularity fallback; new preferences can be incorporated through ALS fold-in and other signals.

## Technology

**Frontend:** React, TypeScript, Vite, TanStack Query, Framer Motion  
**Backend:** Python, FastAPI, SQLite, NumPy, pandas, scikit-learn, implicit, FAISS

## Run locally on Windows

You need **Python 3.12** and Node.js. The checked-in frontend lockfile requires a compatible Node release for its test dependencies: Node **22.22.2 or newer in the 22.x series**, **24.15.0 or newer in the 24.x series**, or **26+**. Other dependencies may impose additional requirements.

Open the project folder in VS Code. In a PowerShell terminal:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe download_data.py
.\.venv\Scripts\python.exe train.py
.\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Keep this terminal running. In a **second** terminal, from the project folder:

```powershell
cd frontend
npm install
npm run dev
```

Open the local URL printed by Vite, normally **http://localhost:5173**. API documentation is at **http://127.0.0.1:8000/docs**.

If the download fails with a certificate error, download `ml-latest-small.zip` from [GroupLens](https://grouplens.org/datasets/movielens/latest/) using a trusted browser, then extract `movies.csv`, `ratings.csv`, and `README.txt` into the project's `data` folder. Do not bypass browser certificate warnings. Review the dataset's included terms before use.

If port 8000 is already in use, stop the previous backend before starting this one. The project does not require PowerShell environment activation; commands above use the virtual environment's Python directly.

## How it works

1. **Offline preparation:** MovieLens ratings are transformed into positive implicit feedback. ALS learns item factors; item-neighbor, content, and popularity signals are also prepared.
2. **Catalog search:** FAISS indexes item vectors. The included index uses exact inner-product search.
3. **Live personalization:** user ratings are stored locally in SQLite. Recommendations are recomputed from the profile, including ALS fold-in using fixed item factors, without fully retraining the shared model.
4. **Ranking:** model scores are blended; movies the user has already rated are filtered out. A popularity fallback handles profiles without liked movies.

The shared item model is not updated when a demo user rates a movie. A separate training run is needed to rebuild its artifacts.

## Evaluation

The packaged experiment report describes a per-user chronological split: approximately 60% train, 20% validation, and 20% test. Hyperparameters are chosen on validation data; the reported test comparison uses the same 592 users with at least one held-out rating of 4 stars or higher. Recall@10 is the average fraction of held-out liked movies appearing in each user's top 10.

| Model | Reported test Recall@10 |
|---|---:|
| Popularity | 4.92% |
| Content: title and genres | 1.40% |
| Original ALS | 8.23% |
| Tuned ALS | 9.14% |
| Hybrid | 9.31% |

These are **results packaged with the project**, not results independently reproduced for this README. The report's paired 95% bootstrap interval for hybrid minus tuned ALS includes zero, so it does not establish a clear hybrid advantage. The earlier Windows benchmark of the original API (16.28 ms p50, 32.51 ms p95 over 100 sequential requests) does not measure the new hybrid endpoint; remeasure the upgraded service on your own machine with `python benchmark.py` while the backend is running.

Important limitations:

- Per-user time splits can include other users' ratings from later calendar dates in training. The packaged global-time check is stricter but evaluates only 28 users.
- The cold-start simulation scores from the first few ratings but filters all prior history, including ratings beyond those few; it is not a fully realistic new-user candidate set.
- Offline ratings are a limited proxy for real user satisfaction, and the data is a small historical sample. Results are not evidence of production performance.
- The repository does not include the dataset, local demo profiles, or generated serving artifacts. Build artifacts locally after downloading the data.

The original experiment report and implementation details are in [technical notes](docs/technical-notes.md); see the caveats above when interpreting its cold-start analysis. Machine-readable results are in `artifacts/experiments.json` and `artifacts/per_user_results.csv`.

## Testing

Install test dependencies with `.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt`, then run `.\.venv\Scripts\python.exe -m pytest -q`. In `frontend`, run `npm test` and `npm run build`. The included `npm run smoke` script uses Unix-style environment syntax and needs adjustment for Windows before it can be relied on there. Docker and optional external poster integration have not been independently verified for this repository.

## Data and attribution

MovieLens data is provided by [GroupLens](https://grouplens.org/datasets/movielens/). Review the dataset's README and usage conditions; the terms restrict commercial or revenue-bearing use without permission and require appropriate acknowledgement in publications. The data is downloaded separately and is not included in this repository.

MovieLens citation: F. Maxwell Harper and Joseph A. Konstan, “The MovieLens Datasets: History and Context,” *ACM Transactions on Interactive Intelligent Systems*, 2015. [DOI: 10.1145/2827872](https://doi.org/10.1145/2827872).
