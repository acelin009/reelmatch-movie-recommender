"""FastAPI backend.  Run:  python -m uvicorn app:app --host 127.0.0.1 --port 8000

Keeps the v1 endpoint GET /recommendations/{user_id} and adds the /api/* routes used by the React app.
"""
from __future__ import annotations
import json, os, re
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen
import logging

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
from pydantic import BaseModel, Field, field_validator

from recsys.config import ARTIFACT_DIR, DB_PATH, DISCOVERY_LEVELS
from recsys.service import RecommenderService, ServiceError
from recsys.store import Store

log = logging.getLogger("recommender")
state: dict = {}
STARS = {x / 2 for x in range(1, 11)}      # 0.5 ... 5.0


@asynccontextmanager
async def lifespan(app):
    state["svc"] = RecommenderService()
    state["store"] = Store(os.environ.get("RECOMMENDER_DB", DB_PATH))
    yield
    state.clear()


app = FastAPI(title="Movie Recommender API", version="2.0", lifespan=lifespan,
              description="MovieLens recommender: implicit ALS + item-kNN + content hybrid, FAISS retrieval, ALS fold-in for new users.")
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(ServiceError)
async def service_error(_: Request, exc: ServiceError):
    return JSONResponse(status_code=exc.status, content={"detail": str(exc)})


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    log.exception("Unhandled error")
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


svc = lambda: state["svc"]
store = lambda: state["store"]


def require_user(uid: str):
    if not re.fullmatch(r"[0-9a-f]{32}", uid) or store().get_user(uid) is None:
        raise HTTPException(404, f"Unknown user '{uid}'")


class RatingIn(BaseModel):
    rating: float = Field(description="Stars from 0.5 to 5.0 in half-star steps")

    @field_validator("rating")
    @classmethod
    def half_steps(cls, v):
        if v not in STARS:
            raise ValueError("rating must be 0.5, 1.0, ... 5.0")
        return v


class UserIn(BaseModel):
    name: str = Field(default="Guest", min_length=1, max_length=40)


# ----------------------------------------------------------------------------- health / meta
@app.get("/health")
def health():
    return {"status": "ok", "movies": svc().n}


@app.get("/api/meta")
def meta():
    return {"genres": svc().genres, "discovery_levels": list(DISCOVERY_LEVELS), "movies": svc().n,
            "manifest": svc().manifest, "posters_enabled": bool(os.environ.get("TMDB_API_KEY")),
            "popularity_label": "Most-liked in MovieLens (static dataset snapshot, not live trends)"}


# ----------------------------------------------------------------------------- catalog
@app.get("/api/movies")
def movies(q: str = Query("", max_length=100), genre: str | None = None, sort: str = "popular",
           limit: int = Query(24, ge=1, le=100), offset: int = Query(0, ge=0)):
    return svc().search(q, genre, sort, limit, offset)


@app.get("/api/movies/{movie_id}")
def movie(movie_id: int):
    return svc().movie(movie_id)


@app.get("/api/movies/{movie_id}/similar")
def similar(movie_id: int, limit: int = Query(12, ge=1, le=30)):
    return svc().similar(movie_id, limit)


# ----------------------------------------------------------------------------- demo users
@app.post("/api/users", status_code=201)
def create_user(body: UserIn = UserIn()):
    return store().create_user(body.name)


@app.get("/api/users/{uid}")
def get_user(uid: str):
    require_user(uid)
    return {**store().get_user(uid), "ratings": len(store().ratings(uid))}


@app.delete("/api/users/{uid}", status_code=204)
def delete_user(uid: str):
    require_user(uid)
    store().delete_user(uid)


@app.get("/api/users/{uid}/ratings")
def user_ratings(uid: str):
    require_user(uid)
    r = store().ratings(uid)
    return {"items": [{**svc().movie(m), "user_rating": s} for m, s in r.items()]}


@app.put("/api/users/{uid}/ratings/{movie_id}")
def put_rating(uid: str, movie_id: int, body: RatingIn):
    require_user(uid)
    svc().movie(movie_id)                   # 404 for unknown movies
    store().set_rating(uid, movie_id, body.rating)
    return {"movie_id": movie_id, "rating": body.rating}


@app.delete("/api/users/{uid}/ratings/{movie_id}", status_code=204)
def remove_rating(uid: str, movie_id: int):
    require_user(uid)
    if not store().delete_rating(uid, movie_id):
        raise HTTPException(404, "Rating not found")


@app.get("/api/users/{uid}/recommendations")
def user_recommendations(uid: str, limit: int = Query(10, ge=1, le=50), model: str = "hybrid",
                         discovery: str = "familiar", genre: str | None = None, explain: bool = True):
    require_user(uid)
    out = svc().recommend(store().ratings(uid), model, discovery, limit, genre, explain)
    return {"user_id": uid, **out}


# ----------------------------------------------------------------------------- model lab
@app.get("/api/model-lab")
def model_lab():
    path = ARTIFACT_DIR / "experiments.json"
    if not path.exists():
        raise HTTPException(404, "No experiment results yet. Run: python -m recsys.experiment")
    out = json.loads(path.read_text(encoding="utf-8"))
    bench = ARTIFACT_DIR / "benchmark.json"
    out["latency"] = json.loads(bench.read_text(encoding="utf-8")) if bench.exists() else None
    for k in ("tuning",):                   # keep the payload small: top 8 configs per family
        out[k] = {fam: rows[:8] for fam, rows in out[k].items()}
    return out


# ----------------------------------------------------------------------------- optional posters (TMDB)
@app.get("/api/poster/{movie_id}")
def poster(movie_id: int):
    """Optional: needs TMDB_API_KEY in the environment (server side only). Without it the UI uses generated art."""
    key = os.environ.get("TMDB_API_KEY")
    if not key:
        raise HTTPException(404, "Posters are disabled (no TMDB_API_KEY configured)")
    m = svc().movie(movie_id)
    cached, url = store().poster(movie_id)
    if not cached:
        title = re.sub(r"\s*\(\d{4}\)\s*$", "", m["title"])
        title = re.sub(r"^(.*), (The|A|An)$", r"\2 \1", re.sub(r"\s*\(.*?\)\s*$", "", title))
        api = f"https://api.themoviedb.org/3/search/movie?api_key={quote(key)}&query={quote(title)}" + (f"&year={m['year']}" if m["year"] else "")
        try:
            with urlopen(api, timeout=8) as r:
                hits = json.load(r).get("results", [])
            path = next((h["poster_path"] for h in hits if h.get("poster_path")), None)
            url = f"https://image.tmdb.org/t/p/w342{path}" if path else None
            store().save_poster(movie_id, url)
        except Exception:
            log.warning("TMDB lookup failed for %s", movie_id)
            raise HTTPException(502, "Poster lookup failed")
    if not url:
        raise HTTPException(404, "No poster found")
    return {"url": url, "attribution": "This product uses the TMDB API but is not endorsed or certified by TMDB."}


# ----------------------------------------------------------------------------- v1 endpoint (unchanged contract)
@app.get("/recommendations/{user_id}")
def recommendations(user_id: int, limit: int = Query(default=10, ge=1, le=10)):
    if user_id < 1:
        raise HTTPException(status_code=400, detail="user_id must be positive")
    return svc().recommend_known_user(user_id, limit)


# Serve the built React app from the same process when it exists (used by Docker): npm run build -> frontend/dist
class SPAStaticFiles(StaticFiles):
    """Serve index.html for unknown paths so deep links like /lab survive a browser refresh."""
    async def get_response(self, path, scope):
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code == 404 and not path.startswith("api/"):
                return await super().get_response("index.html", scope)
            raise


_dist = Path(__file__).parent / "frontend" / "dist"
if _dist.exists():
    app.mount("/", SPAStaticFiles(directory=_dist, html=True), name="web")
