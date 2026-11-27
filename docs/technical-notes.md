# Reelmatch: movie discovery with a recommender you can inspect

A MovieLens movie-discovery app. The front end feels like a screening room; the back end is a small, honestly evaluated
recommender (implicit **ALS** + **item-kNN** + content hybrid, **FAISS** retrieval, **fold-in** for brand-new users)
with an in-app **Model Lab** page that shows how it was tested, including where it is *not* clearly better.

> *Reelmatch is a placeholder name. Posters are generated from each title and genre, so no copyrighted artwork is used
> and the app needs no API keys.*

**Stack:** Python · implicit · FAISS · scikit-learn · FastAPI · SQLite · React 18 · TypeScript · Vite · TanStack Query · Framer Motion

---

## Contents
1. [What you get](#what-you-get) · 2. [Screenshots](#screenshots) · 3. [Run it (Windows + VS Code)](#run-it-windows--vs-code)
4. [Architecture and data flow](#architecture-and-data-flow) · 5. [How recommendations are generated and updated](#how-recommendations-are-generated-and-updated)
6. [Experimental setup](#experimental-setup) · 7. [Results](#results) · 8. [What improved, what didn't](#what-improved-what-didnt)
9. [Limitations](#limitations) · 10. [API](#api) · 11. [Design and library choices](#design-and-library-choices)
12. [Tests](#tests) · 13. [Troubleshooting](#troubleshooting) · 14. [Future work](#future-work)
15. [Résumé bullets](#résumé-bullets) · 16. [Interview guide](#interview-guide) · 17. [Data license and credits](#data-license-and-credits)

---

## What you get

| Page | What it does |
|---|---|
| **Onboarding** (`/start`) | Tap movies you loved (or set 0.5–5 stars). A live preview re-ranks after every pick. No retrain. |
| **Discover** (`/`) | "Recommended for you", "Explore by genre" (same model, filtered), "Most-liked in MovieLens", "Highly rated, widely seen". A model switch (Hybrid / ALS only) and a *familiar ↔ adventurous* control. |
| **"Why this?"** | Two clearly separated explanations: **From the ranking model** (exact split of the score across your liked movies) and a **genre heuristic** labelled *not used for ranking*. |
| **Browse** (`/browse`) | Search, genre filter, sort, paging. URL-shareable filters. |
| **Movie page** | MovieLens facts, your rating, and "similar taste vectors" (exact FAISS nearest neighbours of the movie's ALS vector). |
| **Model Lab** (`/lab`) | Interactive pipeline, model comparison with confidence intervals, significance table, sparse-user and new-user analysis, popularity-bias metrics, FAISS exact-vs-approximate check, measured latency. **Every number is read from the result files; the conclusions that depend on them are computed, not typed in.** |
| **My ratings** | Edit or reset the demo profile (SQLite, no account). |

Accessibility: skip link, visible focus rings, keyboard-operable half-star slider (arrows, 1–5, Delete), native `<dialog>` with focus trap, `prefers-reduced-motion` honoured, mobile bottom navigation.

> "Popular" sections are labelled *Most-liked in MovieLens*, never "trending" or "right now": the data is a static 1996–2018 snapshot.

## Screenshots

I could not capture screenshots in the environment where this was built (no browser was available), so none are included yet. To capture them:

```powershell
pip install playwright
python -m playwright install chromium
# with both servers running (see below):
python scripts/screenshots.py      # writes docs/screenshots/*.png
```
`scripts/screenshots.py` is untested for the same reason; if a selector breaks, take them manually and save to `docs/screenshots/`.

---

## Run it (Windows + VS Code)

Requirements: **Python 3.10–3.12** and **Node.js 18+**. The MovieLens files must be in `data/` (`movies.csv`, `ratings.csv`); if they are missing run `python download_data.py`.

**One-time setup** (VS Code terminal in the project folder, PowerShell):

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt

python train.py                 # builds artifacts/serving (about 10 s)
# optional, about 3 min: re-run the full offline experiment and re-select hyperparameters first
# python train.py --evaluate

cd frontend
npm install
cd ..
```

**Every time: two terminals** (Terminal → New Terminal, then split with the ⊞ icon):

```powershell
# Terminal 1: backend  (project folder, venv active)
python -m uvicorn app:app --host 127.0.0.1 --port 8000 --reload
```
```powershell
# Terminal 2: frontend
cd frontend
npm run dev
```
Open **http://localhost:5173**. API docs: http://127.0.0.1:8000/docs.
(`.vscode/tasks.json` also provides a **Start both** task: *Terminal → Run Task*.)

**Check everything works**

```powershell
python -m pytest -q                      # 31 backend tests
cd frontend; npm test; npm run build     # 12 unit tests, typecheck + production build
# with the API running:  npm run smoke   # 4 integration tests of the real UI against the live API
cd ..; python benchmark.py               # re-measures latency on YOUR machine -> artifacts/benchmark.json
```

**Optional real posters.** Get a free TMDB key, then in Terminal 1 *before* starting the API: `$env:TMDB_API_KEY = "your-key"`.
The key lives only on the server. *This path is implemented but untested against live TMDB.* Without a key the app is fully functional.

**Docker (optional, untested).** `python train.py`, then `docker compose up --build`, then open http://localhost:8000. I had no Docker in the authoring environment, so treat the `Dockerfile` as a starting point.

**Single process without Docker:** `cd frontend; npm run build`, then run only the backend; it serves `frontend/dist` at http://127.0.0.1:8000 (deep links like `/lab` work on refresh).

**Upgrading your existing folder:** unzip over it. Old files (`service.joblib`, `items.faiss`, `metrics.json`) are no longer used; the original `train.py`, `app.py` and README are kept in `legacy/`.

---

## Architecture and data flow

```mermaid
flowchart LR
  subgraph Browser["Browser: React + TypeScript (Vite)"]
    UI["Pages: Discover, Start, Browse, Movie, Model Lab"] --> RQ["TanStack Query cache (optimistic ratings)"]
  end
  RQ -- "/api/* (Vite proxy, one origin)" --> API
  subgraph Server["FastAPI process"]
    API["app.py: validation, errors"] --> SVC["RecommenderService"]
    API --> DB[("SQLite: demo users + ratings")]
    SVC --> FA["FAISS exact indexes<br/>(inner product, cosine)"]
    SVC --> ART[["artifacts/serving: ALS vectors, item-kNN, TF-IDF, catalog"]]
  end
  subgraph Offline["Offline (Python, run on demand)"]
    EXP["recsys.experiment: split, tune on validation, test once"] --> RES[["experiments.json"]]
    BLD["recsys.build: fit on all ratings"] --> ART
  end
  RES -. "/api/model-lab" .-> API
```

**What happens when you rate a movie**

```mermaid
sequenceDiagram
  participant U as You
  participant F as React
  participant A as FastAPI
  participant S as SQLite
  participant M as Recommender
  U->>F: click 4.5 stars on a movie
  F->>F: optimistic update (stars appear instantly)
  F->>A: PUT /api/users/{id}/ratings/{movie}
  A->>S: upsert rating
  F->>A: GET /api/users/{id}/recommendations
  A->>S: read this user's ratings
  A->>M: liked movies (rating >= 4) + rated movies
  M->>M: ALS fold-in, item-kNN + content scores, blend, hide rated
  M-->>A: top-N + exact score attribution
  A-->>F: JSON
  F-->>U: updated shelves ("Why this?" ready)
```

## How recommendations are generated and updated

1. **Input** is only the user's *liked* movies (rating ≥ 4). Lower ratings are never a negative signal; they just hide the movie.
2. **ALS fold-in.** The trained model has a vector per movie. For a user it solves one small least-squares problem for *their* vector with the movie vectors frozen. I verified this matches `implicit`'s own `recalculate_user` to about 1e-6, and that scoring test users by fold-in gives the same Recall@10 as their trained vectors (9.14% both ways).
3. **Item-kNN** adds up item-to-item cosine similarity to the liked movies; **content** adds TF-IDF title/genre similarity.
4. Each signal is standardised per user and blended with **weights chosen on the validation split** (ALS 1.0, item-kNN 1.0, popularity 0.25, content 0.25). The discovery control only changes the popularity weight (0.25 / 0 / −0.5 / −1).
5. **Everything the user has rated is removed** (any star rating), then the top N is returned.
6. **Explanations.** The three personal signals are linear in the liked movies, so each recommendation's score splits *exactly* into per-liked-movie contributions (a unit test checks the ALS part sums to the score). That is the "From the ranking model" block. The genre block is a separate heuristic and is labelled as such.

| Updates immediately (every request) | Needs a rebuild (`python train.py`) |
|---|---|
| Your taste vector, your scores, your list, your explanations | Movie vectors, item-to-item similarities, popularity counts |
| | Other users' recommendations (your ratings are **not** fed back into the shared model) |
| | The numbers on the Model Lab page (`python train.py --evaluate`) |

This is **fold-in on a frozen model, computed per request**. It is not online learning and not a streaming pipeline.

**FAISS.** Two *exact* indexes (`IndexFlatIP`): inner product for ALS-only ranking and cosine for "similar movies". The hybrid blends signals over the whole catalog with NumPy (the same computation the offline evaluation scores, so online and offline agree). With 9,742 movies × 32 dimensions a FAISS search takes ~0.04 ms, so an approximate index adds error and no speed (measured below). The v1 API asked FAISS for the entire catalog on every request (~1.1 ms); it now requests `N + already-rated` neighbours.

---

## Experimental setup

* **Data:** MovieLens `ml-latest-small`: 100,836 ratings, 610 users, 9,742 movies.
* **Split (per user, chronological):** oldest ~60% **train** (60,002 ratings), next ~20% **validation** (20,417), newest ~20% **test** (20,417); `ceil(0.2·n)` each, timestamp ties broken by movieId. *Train + validation equals v1's training set exactly*, and test equals v1's holdout.
* **Tuning used validation only** (fit on train, score validation): ALS grid of 54 configs × 2 seeds, 3 content-feature variants, 6 item-kNN shrinkages, 48 hybrid weight combinations. **Test was then evaluated once** (fit on train + validation).
* **Relevance:** a held-out rating ≥ 4. **Candidates:** every movie the user has not rated in their history. **Users:** those with ≥ 1 relevant held-out movie: **598** (validation) and **592** (test). All systems use identical users, candidates and relevance. Users with no liked movies in their history (2 of the 592) get the popularity list for every personalised system.
* **Metrics @10** (macro-averaged over users). *Recall* = hits / number of relevant held-out movies (capped at 10 ÷ that number for heavy raters, so it falls with history size). *Precision* = hits / 10. *NDCG* = binary-relevance, 1/log₂(rank+1) gains. *Hit rate* = share of users with ≥ 1 hit. *Coverage* = distinct movies recommended to anyone ÷ 9,742. *Genre diversity* = mean pairwise (1 − Jaccard) between genre sets in a list. *Popularity percentile* = mean percentile of recommended movies' training-like counts (100 = most-liked).
* **Uncertainty:** 95% percentile bootstrap over users (2,000 resamples); *paired* bootstrap for differences between systems.
* **Extra checks (no re-tuning):** a **new-user simulation** (5 folds of users; a model trained *without* each fold scores its users from only their first *k* ratings), a **global-time-cutoff** split, **5 ALS seeds**, and **FAISS exact vs HNSW**.
* Full details, tuning tables and environment: `artifacts/experiments.json` (also shown in the Model Lab). Per-user results: `artifacts/per_user_results.csv`.

## Results

All numbers below were produced by `python -m recsys.experiment` (runtime 184 s on 1 CPU thread).

**Test split, Recall@10 and friends (592 users):**

| System | Recall@10 | 95% CI | Precision | NDCG | Hit rate | Coverage | Diversity | Pop. percentile |
|---|---|---|---|---|---|---|---|---|
| Popularity | 4.92% | 4.11–5.74 | 6.08% | 7.94% | 32.6% | 0.9% | 0.776 | 99.9 |
| Content (title + genres) | 1.40% | 0.98–1.92 | 1.22% | 1.63% | 11.0% | 9.4% | 0.470 | 61.2 |
| Item-kNN | 8.31% | 7.15–9.45 | 8.85% | 10.98% | 45.9% | 5.2% | 0.786 | 98.4 |
| ALS, **v1 settings** | 8.23% | 7.11–9.55 | 7.50% | 9.77% | 43.4% | 8.0% | 0.797 | 98.0 |
| ALS, tuned | 9.14% | 7.91–10.45 | 9.12% | 11.87% | 48.6% | 5.1% | 0.789 | 99.1 |
| **Hybrid (final)** | **9.31%** | 8.04–10.63 | 9.49% | 12.34% | 48.1% | 3.8% | 0.787 | 99.3 |

*Historical baseline reproduced:* v1's ALS 8.23% and content 1.40% on the same 592 users came out exactly (8.2287% / 1.4045%). The old 16.28 / 32.51 ms API timings came from your machine and are **not** comparable to the sandbox timings below.

**Are the differences real?** (paired bootstrap, percentage points)

| Comparison | Difference | 95% interval | Verdict |
|---|---|---|---|
| ALS vs popularity | +4.23 | +3.01 to +5.47 | **Real** |
| Hybrid vs item-kNN | +1.00 | +0.30 to +1.79 | Real (small) |
| Tuned ALS vs v1 settings | +0.91 | −0.10 to +1.95 | Not distinguishable |
| **Hybrid vs ALS** | **+0.17** | **−0.26 to +0.59** | **Not distinguishable** |

Across 5 seeds, ALS ranged 8.89–9.23% and the hybrid 9.31–9.51%.

**By history size (test; same 592 users):**

| Ratings in history | Users | Popularity | Item-kNN | ALS (v1 settings) | ALS (tuned) | Hybrid |
|---|---|---|---|---|---|---|
| 1–20 | 79 | 7.49% | 11.96% | 11.08% | 12.05% | 12.30% |
| 21–50 | 191 | 6.14% | 11.70% | 12.49% | 13.59% | 13.81% |
| 51+ | 322 | 3.56% | 5.40% | 5.00% | 5.79% | 5.91% |

(Recall is lower for heavy raters mostly because they have many more held-out likes than 10 slots can hold, not because the model is worse for them.)

**Brand-new users** (users held out of training; scored from only their first *k* ratings; same test likes):

| Known ratings *k* | Users with ≥ 1 like among them | Popularity | Item-kNN | ALS fold-in | Hybrid |
|---|---|---|---|---|---|
| 3 | 502 / 592 | 5.00% | 4.74% | 5.07% | 5.12% |
| 5 | 543 / 592 | 5.00% | 4.73% | 5.46% | 5.56% |
| 10 | 579 / 592 | 5.00% | 5.18% | 5.76% | 6.37% |
| 20 | 587 / 592 | 5.00% | 6.55% | 6.92% | 7.34% |

With 3 ratings the personalised models are barely better than popularity; the advantage grows with *k*. Users with no likes get the popularity list.

**Stricter protocol: one global time cutoff** (test begins 2016-03-22; 28 users; hyperparameters *not* re-tuned): popularity 3.84%, content 0.03%, **item-kNN 4.62%**, ALS 3.77%, hybrid 4.40%. Scores drop sharply, ALS falls to about popularity's level, and item-kNN comes out best. 17.4% of the test likes are on movies no training user liked, which no collaborative model can recommend. **The per-user split above is the more flattering protocol, and the 28-user sample is small.**

**Popularity bias and the discovery control** (final hybrid, descriptive; nothing was selected from this table):

| Setting (popularity weight) | Recall@10 | Coverage | Diversity | Pop. percentile |
|---|---|---|---|---|
| Crowd favourites (+0.25, **validated default**) | 9.31% | 3.8% | 0.787 | 99.3 |
| Balanced (0) | 9.49% | 4.9% | 0.779 | 99.0 |
| Adventurous (−0.5) | 9.53% | 7.1% | 0.759 | 98.1 |
| Deep cuts (−1.0) | 8.85% | 8.9% | 0.735 | 96.9 |

**FAISS (592 queries, search call only, 1 thread):** exact search = NumPy ranking for 99.7% of users (remaining differences are float32/float64 near-ties). HNSW agreed with exact on 98.8% of top-10 lists and was not faster (0.048 ms vs 0.042 ms p50). Whole-catalog search (what v1 did): 1.13 ms p50.

**API latency (this sandbox: Linux, 1 vCPU, Python 3.12, uvicorn 1 worker, localhost; sequential requests with `urllib`; 200 measured after 10 warm-up each):**

| Endpoint | p50 | p95 |
|---|---|---|
| `GET /api/users/{id}/recommendations?limit=10` (hybrid, 12 rated movies, **with explanations**) | 4.41 ms | 4.89 ms |
| same, `explain=false` | 2.70 ms | 3.46 ms |
| same, `model=als` (FAISS retrieval) | 2.02 ms | 2.75 ms |
| `GET /recommendations/1` (v1 endpoint) | 1.51 ms | 1.76 ms |
| `GET /api/movies?q=star&limit=24` | 4.21 ms | 4.85 ms |

These are single-user, sequential, local numbers. They say nothing about concurrency or deployment; **re-run `python benchmark.py` on your machine** and use those numbers in conversation.

## What improved, what didn't

**Improved**
* A proper evaluation: validation/test separation, a popularity baseline, uncertainty, group sizes, and robustness checks. This was the biggest change and the most valuable one.
* Tuning clearly mattered on the validation split (ALS configs there ranged from 8.6% to 11.2% Recall@10), and tuned ALS is ~0.9 points above the v1 settings on test (9.14% vs 8.23%), but that test difference is **within noise**; I would not claim it as an improvement on this sample.
* A real bug fix: v1 excluded only *training-split* ratings when serving, so it could recommend movies a user had already rated in the held-out period. Serving now removes every rating.
* New-user support without retraining (fold-in), exact explanations, exact FAISS use with a justified index choice, persistence, tests.

**Did not improve / honest negatives**
* **The hybrid is not demonstrably better than ALS** (+0.17 points, interval spans zero). It was ahead of ALS in all 3 history groups, all 4 new-user sizes and all 5 seeds, which is why it is the default, but each gap is small. ALS-only remains selectable.
* **Content-based recommendation (1.40%) is weak.** On validation, the v1 title+genre features (1.53%) beat both alternatives I tried (genres + decade 1.25%, genres only 0.53%). Its real value would be recommending *new* movies with no ratings, which this offline test cannot show.
* **Popularity bias is not solved.** The discovery control raises catalog coverage from 3.8% to 7.1–8.9%, but mean popularity percentile only drops from 99.3 to 98.1–96.9.
* **Under a global time split ALS falls to popularity's level**, and item-kNN is best. I kept the hybrid because it won on the validation split I fixed in advance; I did not switch after seeing this.

## Limitations

* **Small data.** 610 users; intervals are wide (about ±1.3 points) and the global-cutoff test has 28 users.
* **Tuning grids were modest and the winners sit at their edges.** The best ALS config used the smallest factor count (32) and smallest alpha (1) tried; the best item-kNN used no shrinkage. A wider search might find slightly better settings. I did not explore it.
* **Time leakage (mild).** Per-user chronological splits keep each user's own future hidden, but other users' later ratings are in training. The global-cutoff run quantifies the effect.
* **Offline ≠ online.** Recall on past ratings doesn't measure whether anyone enjoys a list. Ratings are what people chose to watch and rate, so they are biased toward popular movies.
* **Demo users don't feed back** into the shared model (by design; see the update table).
* **Not production-scale.** SQLite, one process, one core, 10k movies. The scaling path is Postgres, a feature/vector store, and batch retraining on a schedule.
* **Posters:** generated art is decorative; the optional TMDB path is untested here.
* **What I could and could not verify while building this.** Verified: all backend and unit tests, the full offline experiment, live API behaviour and latency, a jsdom integration test of the real React app against the live API, the production build, and the single-process static-serving mode. **Not verified:** the visual appearance in a real browser (no browser was available, so layout and contrast were designed deliberately but never checked by eye), Windows, Docker, the TMDB path, the screenshot script, and touch behaviour on a phone.

## API

Interactive docs at `/docs`. Main routes:

| Route | Purpose |
|---|---|
| `GET /api/movies?q=&genre=&sort=popular\|rating\|year\|title&limit=&offset=` | Search and browse (limit ≤ 100) |
| `GET /api/movies/{id}` · `GET /api/movies/{id}/similar` | Movie facts · FAISS nearest neighbours (404 if unknown; says so when a movie has too few likes to place reliably) |
| `POST /api/users` · `GET/DELETE /api/users/{id}` | Anonymous demo user |
| `PUT/DELETE /api/users/{id}/ratings/{movie}` | Rate (0.5–5 in half steps; 422 otherwise) or remove |
| `GET /api/users/{id}/recommendations?model=hybrid\|als\|popularity&discovery=…&genre=&limit=&explain=` | Recommendations (cold users get a labelled popularity fallback) |
| `GET /api/model-lab` | Experiment + benchmark results |
| `GET /api/poster/{id}` | Optional TMDB proxy (404 without a key) |
| `GET /recommendations/{user_id}` | **v1 endpoint, contract preserved** (trained vectors for MovieLens users) |

Errors are JSON `{"detail": "..."}` with 404 / 422 / 400 / 500; unexpected errors are logged and never leak internals.

## Design and library choices

* **Vite + React + TypeScript (strict).** Fast dev server, tiny config; the dev server proxies `/api` so the browser has one origin and no secrets or CORS in the bundle.
* **TanStack Query.** The app is mostly server state (ratings, recommendations). It gives caching, request de-duplication, and *optimistic* rating updates with rollback, so stars respond instantly.
* **React Router** for URL-addressable pages (shareable filters, deep links). **Framer Motion** only for small, user-triggered motion; `MotionConfig reducedMotion="user"` plus a CSS media query disable motion on request.
* **Hand-written CSS with custom properties** (no UI kit or Tailwind) to keep the identity distinctive and dependencies low; **self-hosted fonts** via `@fontsource` (Bricolage Grotesque for display, Figtree for text) so the app works offline.
* **Hand-rolled SVG/CSS charts** instead of a chart library: a few simple chart types, no dependency, and values are always also present as text or tables.
* **Native `<dialog>`** for the explanation sheet: focus trap and Escape for free.
* **Visual identity:** an aubergine "screening room" with a slow projector-beam gradient; amber for actions, rose for *your* ratings, teal reserved strictly for model/data content so you always know when you are reading the science. **Generated posters** (genre sets the motif, a hash of the title sets colour and layout) are the signature element and make the no-API-key experience deliberate rather than a placeholder.
* **Python:** `implicit` for ALS, `scipy.sparse` for item-kNN, `scikit-learn` TF-IDF, `faiss-cpu` for retrieval, stdlib `sqlite3` for storage, and **no pickles**: artifacts are `.npz`/`.json`/`.faiss`.

## Tests

* `tests/` (31, pytest): metrics checked by hand (recall/precision/NDCG/diversity), split correctness (chronological, disjoint, sizes), fold-in equals `implicit`, popularity fallback, **never returns already-rated movies** (hybrid, ALS, popularity; low ratings too), **cold-start behaviour** (no likes, only low ratings, a single like), FAISS path vs dense ranking, explanation attribution sums to the model score, genre/validation errors, the full API lifecycle, v1 endpoint contract.
* `frontend/src` (12, Vitest + Testing Library): title formatting, deterministic poster generation, keyboard behaviour and ARIA of the rating slider, the significance verdict.
* `frontend/smoke` (4): renders the real app in jsdom against a running API: onboarding → rating → personalised shelf → "Why this?" dialog, Model Lab from the real experiment files, movie page, empty and not-found states (`npm run smoke`). This test caught two real bugs (a flash of the wrong page and a double-mounted route).

## Troubleshooting

| Symptom | Fix |
|---|---|
| App shows "The API isn't reachable" | Start the backend (Terminal 1) and confirm http://127.0.0.1:8000/health returns `{"status":"ok"}`. |
| `Serving artifacts not found` | Run `python train.py` (needs `data/ratings.csv` and `movies.csv`; `python download_data.py` fetches them). |
| Model Lab: "No experiment results yet" | `python train.py --evaluate` (about 3 min). |
| `Activate.ps1 cannot be loaded` (PowerShell) | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or use `.\.venv\Scripts\activate.bat` in cmd. |
| `pip install implicit` / `faiss-cpu` fails | Use Python 3.10–3.12 (64-bit) and upgrade pip: `python -m pip install -U pip`. |
| Port 8000 or 5173 in use | Change the port and set `VITE_API_TARGET` in `frontend/.env` to match. |
| Ratings "disappeared" | The id is stored in the browser's localStorage; a different browser/profile is a different demo user. |
| Numbers differ slightly after re-running | Results were identical on repeat runs here, but BLAS threading can differ in the last digits across machines; intervals should overlap. |

## Future work

* A **global-time evaluation with more data** (MovieLens 1M/25M) and a model that holds up under it (e.g. time-aware or session-based features).
* **Popularity-debiased training or re-ranking** (inverse-propensity weighting, MMR) using the coverage metrics already in place.
* **Feed demo ratings back** via scheduled retraining; an ANN index (HNSW/IVF) only once the catalog is large enough to need it.
* Content: swap TF-IDF for text/poster embeddings to help cold *items*.
* An **online evaluation** design (A/B test or interleaving), since offline recall can't answer "do people like it?".
* A **wider hyperparameter search**, since the current winners sit at grid edges.

---

## Résumé bullets

*Based only on work done and numbers measured above. Pick one; adjust the verbs to taste.*

* **Option A (evaluation-focused).** Rebuilt a MovieLens recommender evaluation with a per-user chronological train/validation/test split and bootstrap confidence intervals; tuned ALS, item-kNN and a hybrid on validation only, and showed ALS beats a popularity baseline (Recall@10 9.1% vs 4.9% on 592 test users; +4.2 pts, 95% CI 3.0–5.5), while reporting that the hybrid's +0.2-pt edge over ALS was not statistically significant.
* **Option B (product + engineering).** Built a full-stack movie discovery app (React/TypeScript, FastAPI, SQLite, FAISS) where new users get personalised recommendations immediately via ALS fold-in (no retraining), with exact per-movie score explanations; backed by 47 automated tests, an integration test of the UI against the live API, and a measured p50 4.4 ms / p95 4.9 ms on 200 sequential local requests (1-vCPU Linux sandbox).

## Interview guide

**The 30-second version.** "I built a movie recommender on MovieLens and, more importantly, learned to evaluate it honestly. It combines matrix factorisation (ALS), item-to-item similarity and a content signal. New users get recommendations immediately because I compute their taste vector on the fly against the trained model. The app has an in-app lab page showing the results, including that my hybrid wasn't significantly better than plain ALS."

**Concepts in plain language**
* **Collaborative filtering:** "people who liked what you liked also liked X". No movie content needed.
* **Implicit feedback:** I only know what people liked (≥ 4 stars), not what they disliked; an unrated movie isn't a "no". ALS handles this by trusting liked entries more.
* **ALS / embeddings:** every user and movie becomes a short list of numbers (32 here); a high dot product means "likely to like". ALS finds them by alternately solving for users and for movies.
* **Fold-in:** for a new user, hold the movie numbers fixed and solve for just their numbers from the movies they liked. Instant, but the shared model isn't updated.
* **FAISS:** a library for fast nearest-neighbour search over vectors. I use the *exact* version, because 9.7k movies is tiny; I measured an approximate index and it wasn't faster.
* **Recall@10:** of the movies this user later liked, how many were in my top 10? **NDCG** also rewards putting hits near the top.
* **Cold start:** few or no ratings. I measured it: with 3 ratings the personalised models are barely above popularity.
* **Why a time split, not random:** random splits let the model peek at the future. Per-user chronological hides each user's future; a global cutoff is stricter, and my results got noticeably worse under it.
* **Confidence interval / bootstrap:** resample the users many times to see how much a score would wiggle by chance. If two systems' difference interval includes zero, I can't claim one is better.

**Questions you should expect**
* *"Is 9.3% good?"* "Context: popularity gets 4.9%, so about double. But recall here is capped by how many held-out likes a user has, so I focus on comparisons under identical conditions, with confidence intervals, not the absolute figure."
* *"Did the hybrid beat ALS?"* "Slightly in every slice I checked, but the difference isn't statistically significant (+0.17 pts, CI −0.26 to +0.59). I shipped it as default because it was never behind, and kept ALS selectable."
* *"What went wrong?"* "Under a global time split ALS dropped to popularity's level and item-kNN won; and popularity bias is only slightly reduced by my discovery control. Both are on the Model Lab page."
* *"How do you prevent leakage / overfitting to the test set?"* "Hyperparameters and blend weights came from a separate validation split; test was evaluated once. I also ran checks without re-tuning."
* *"How would it scale?"* "Today it's one process with SQLite on 10k movies. For scale: Postgres, scheduled batch retraining, an ANN index for millions of items, and caching of user vectors."
* *"How do the explanations work, and are they honest?"* "The score is a linear blend, so I can split it exactly across the movies you liked. That's the model-based one. The genre badge is a separate heuristic and is labelled as such."
* *"What would you do next?"* "A larger dataset with a time-based evaluation, popularity debiasing, and an online test."

**Be ready to say what you did *not* verify:** visual QA in a browser on your own machine, a Windows run, Docker, TMDB posters. (Run the app and capture the screenshots before an interview.)

---

## Data license and credits

* **Dataset:** MovieLens `ml-latest-small` (GroupLens Research, University of Minnesota), https://grouplens.org/datasets/movielens/latest/ . Provided for **non-commercial research and education**; it may **not be redistributed** without GroupLens' permission, which is why `data/` is git-ignored and not included in this repository. Please cite: F. Maxwell Harper and Joseph A. Konstan. 2015. *The MovieLens Datasets: History and Context.* ACM Transactions on Interactive Intelligent Systems 5(4), 19:1–19:19. https://doi.org/10.1145/2827872
* This project is not endorsed by GroupLens and is not affiliated with any streaming service.
* Optional posters use the TMDB API: *this product uses the TMDB API but is not endorsed or certified by TMDB.*
* Fonts: Bricolage Grotesque and Figtree (SIL Open Font License) via Fontsource.
* Libraries: `implicit` (MIT), FAISS (MIT), scikit-learn (BSD), FastAPI (MIT), React (MIT), TanStack Query (MIT), Framer Motion (MIT).
