"""Shared constants and paths. Everything that defines the experiment lives here."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
ARTIFACT_DIR = ROOT / "artifacts"
SERVING_DIR = ARTIFACT_DIR / "serving"
DB_PATH = ROOT / "demo.sqlite3"

K = 10                 # list length used for every metric
LIKE_THRESHOLD = 4.0   # a rating >= 4 stars counts as "liked" (the relevance definition)
VAL_FRAC = 0.2         # per user: most recent 20% -> test, the 20% before that -> validation
TEST_FRAC = 0.2
SEED = 42
BUCKETS = (("1-20", 1, 20), ("21-50", 21, 50), ("51+", 51, 10**9))  # by history size, as in v1

# Used only if artifacts/experiments.json is missing. `python -m recsys.experiment` overwrites the
# choice with whatever the validation split selects (these are the values it selected on 2026-11-27).
DEFAULT_CHOSEN = {
    "content_features": "title_genres",
    "knn_shrink": 0,
    "als": {"factors": 32, "regularization": 0.1, "alpha": 1.0, "iterations": 30},
    "hybrid_weights": {"als": 1.0, "popularity": 0.25, "content": 0.25, "item_knn": 1.0},
}
# Weight on the popularity signal for the app's discovery control (see experiments.json -> discovery_tradeoff)
DISCOVERY_LEVELS = {"familiar": 0.25, "balanced": 0.0, "adventurous": -0.5, "off_the_beaten_path": -1.0}
MIN_LIKES_FOR_SIMILAR = 5     # item vectors with fewer likes are too noisy to show as "similar movies"
