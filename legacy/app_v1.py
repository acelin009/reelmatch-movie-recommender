"""Serve precomputed recommendations; unknown users receive popular items."""
from contextlib import asynccontextmanager
from pathlib import Path
import faiss
import joblib
import numpy as np
from fastapi import FastAPI, HTTPException, Query

state = {}


@asynccontextmanager
async def lifespan(app):
    path = Path("artifacts/service.joblib")
    if not path.exists() or not Path("artifacts/items.faiss").exists():
        raise RuntimeError("Artifacts missing. Run python download_data.py then python train.py.")
    # Load only artifacts you generated yourself; joblib files can execute code.
    state.update(joblib.load(path))
    state["index"] = faiss.read_index("artifacts/items.faiss")
    yield
    state.clear()


app = FastAPI(title="Movie Recommender", lifespan=lifespan)


@app.get("/health")
def health():
    return {"status": "ok", "movies": len(state["movies"])}


@app.get("/recommendations/{user_id}")
def recommendations(user_id: int, limit: int = Query(default=10, ge=1, le=10)):
    if user_id < 1:
        raise HTTPException(status_code=400, detail="user_id must be positive")
    u = state["users"].get(user_id)
    if u is None:
        ids = np.argsort(-state["popularity"], kind="stable")
        method, seen = "popular_fallback", set()
    else:
        query = np.ascontiguousarray(state["user_factors"][u:u+1], dtype=np.float32)
        _, indices = state["index"].search(query, len(state["movies"]))
        ids = indices[0]
        method, seen = "als", set(state["seen"].get(u, []))
    selected = [int(i) for i in ids if i >= 0 and i not in seen][:limit]
    return {"user_id": user_id, "method": method,
            "recommendations": [{"movie_id": int(state["movies"][i]["movieId"]),
                                  "title": state["movies"][i]["title"],
                                  "genres": state["movies"][i]["genres"]} for i in selected]}
