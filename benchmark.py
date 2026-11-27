"""Measure local end-to-end HTTP latency while the API is running (python benchmark.py).

Sequential requests over localhost with urllib, after a warm-up. This is NOT a load test: it says nothing
about concurrent traffic or deployed performance. Results are saved to artifacts/benchmark.json.
"""
import argparse, json, os, platform, time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen, Request
import numpy as np

ARTIFACTS = Path(__file__).parent / "artifacts"
DEMO_LIKES = {1: 5, 260: 5, 1196: 4.5, 1210: 5, 2571: 4, 589: 4, 1240: 4.5, 296: 5, 356: 4, 318: 5, 593: 4.5, 527: 4}


def call(base, path, method="GET", body=None):
    req = Request(base + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                  headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=30) as r:
        raw = r.read()
        return json.loads(raw) if raw else None


def measure(base, path, n, warmup):
    samples = []
    for i in range(n + warmup):
        t = time.perf_counter()
        call(base, path)
        if i >= warmup:
            samples.append((time.perf_counter() - t) * 1000)
    return {"path": path, "requests": n, "warmup_requests": warmup,
            "p50_ms": round(float(np.percentile(samples, 50)), 2), "p95_ms": round(float(np.percentile(samples, 95)), 2),
            "mean_ms": round(float(np.mean(samples)), 2)}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8000")
    ap.add_argument("--requests", type=int, default=200)
    ap.add_argument("--warmup", type=int, default=10)
    a = ap.parse_args()
    if a.requests < 1:
        ap.error("--requests must be positive")
    uid = call(a.base, "/api/users", "POST", {"name": "benchmark"})["id"]
    try:
        for m, r in DEMO_LIKES.items():
            call(a.base, f"/api/users/{uid}/ratings/{m}", "PUT", {"rating": r})
        endpoints = {
            "hybrid recommendations, 12 rated movies, with explanations": f"/api/users/{uid}/recommendations?limit=10",
            "hybrid recommendations, no explanations": f"/api/users/{uid}/recommendations?limit=10&explain=false",
            "ALS-only recommendations (FAISS retrieval)": f"/api/users/{uid}/recommendations?limit=10&model=als&explain=false",
            "v1 endpoint: trained ALS vector for MovieLens user 1": "/recommendations/1",
            "movie search": "/api/movies?q=star&limit=24",
        }
        results = {name: measure(a.base, path, a.requests, a.warmup) for name, path in endpoints.items()}
    finally:
        try:
            call(a.base, f"/api/users/{uid}", "DELETE")
        except Exception:
            pass
    out = {"measured_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "setup": {"client": "python urllib, sequential (one request at a time)", "server": "uvicorn, 1 worker, localhost",
                     "machine": f"{platform.platform()} | cpus={os.cpu_count()} | python {platform.python_version()}",
                     "note": "Local single-user measurement; not a load test and not representative of a deployed service."},
           "endpoints": results}
    ARTIFACTS.mkdir(exist_ok=True)
    (ARTIFACTS / "benchmark.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))
