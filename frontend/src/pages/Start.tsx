import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type Movie } from "../api";
import { Poster } from "../components/Poster";
import { RatingInput } from "../components/RatingInput";
import { ErrorState, SkeletonRow } from "../components/States";
import { useDebounced, useRate, useRatingMap, useRecs, useSession } from "../hooks";
import { displayTitle, isLike } from "../lib/format";

const STRENGTH = {
  none: "Pick a few movies you love.",
  starting: "A start. Two or three more helps a lot.",
  growing: "Taking shape.",
  solid: "A solid profile.",
} as const;

function PickCard({ movie }: { movie: Movie }) {
  const ratings = useRatingMap();
  const rate = useRate();
  const mine = ratings[movie.id] ?? null;
  const title = displayTitle(movie.title);
  return (
    <div className={`pick ${mine !== null ? "on" : ""}`} role="listitem">
      <button className="pick-poster" aria-pressed={mine !== null} onClick={() => rate.mutate({ movie, stars: mine === null ? 5 : null })}
        aria-label={`${title}${movie.year ? ` (${movie.year})` : ""}: ${mine === null ? "mark as loved" : "remove"}`}>
        <Poster movie={movie} />
        <span className="pick-check" aria-hidden>{mine !== null ? "✓" : "+"}</span>
      </button>
      <p className="pick-title">{title}</p>
      {mine !== null && <RatingInput size="sm" value={mine} label={`Your rating for ${title}`} onChange={(v) => rate.mutate({ movie, stars: v })} />}
    </div>
  );
}

export default function Start() {
  const nav = useNavigate();
  const { finishOnboarding } = useSession();
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 250);
  const list = useQuery({ queryKey: ["movies", "start", dq], queryFn: () => api.movies({ q: dq, sort: "popular", limit: dq ? 24 : 48 }) });
  const preview = useRecs({ limit: 6, explain: false });
  const ratings = useRatingMap();
  const total = Object.keys(ratings).length;
  const liked = Object.values(ratings).filter(isLike).length;
  const done = () => { finishOnboarding(); nav("/"); };
  return (
    <div className="page start">
      <div className="start-main">
        <h1>What have you loved?</h1>
        <p className="lede">Tap the movies you’ve seen and liked. Change the stars if “loved” is too strong. Rating 4 stars or more counts as a like; lower ratings only hide a movie from your recommendations.</p>
        <div className="field">
          <label htmlFor="start-search">Can’t see one? Search by title</label>
          <input id="start-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Heat" />
        </div>
        {list.isLoading ? <SkeletonRow count={8} /> : list.isError ? <ErrorState error={list.error} retry={() => list.refetch()} />
          : list.data!.items.length === 0 ? <p className="muted pad">No titles match “{dq}”. Check the spelling or try fewer words.</p>
          : <div className="pick-grid" role="list" aria-label={dq ? "Search results" : "Popular movies"}>{list.data!.items.map((m) => <PickCard key={m.id} movie={m} />)}</div>}
      </div>
      <aside className="start-side" aria-labelledby="side-h">
        <h2 id="side-h">Your picks so far</h2>
        <div className="meter" aria-hidden><i style={{ width: `${Math.min(100, liked * 10)}%` }} /></div>
        <p aria-live="polite"><strong>{liked}</strong> liked, {total - liked} lower-rated. {STRENGTH[preview.data?.profile.strength ?? "none"]}</p>
        <h3>Live preview</h3>
        {preview.data && (
          <>
            <p className="fine muted">{preview.data.method === "popularity_fallback" ? "Still just the most-liked movies." : "Recomputed with each pick: your likes are folded into the trained ALS model and blended with item-kNN and content signals."}</p>
            <ol className="preview" aria-busy={preview.isFetching}>
              {preview.data.recommendations.map((r) => <li key={r.id}><Link to={`/movie/${r.id}`}>{displayTitle(r.title)}</Link><span>{r.year}</span></li>)}
            </ol>
          </>
        )}
        <button className="btn primary block" onClick={done}>{liked === 0 ? "Skip for now" : "See my full picks"}</button>
      </aside>
    </div>
  );
}
