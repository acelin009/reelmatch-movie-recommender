import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type Discovery, type ModelKind, type Rec } from "../api";
import { MovieCard } from "../components/MovieCard";
import { Poster } from "../components/Poster";
import { Row } from "../components/Row";
import { ErrorState, SkeletonRow } from "../components/States";
import { WhySheet } from "../components/WhySheet";
import { useMeta, useRatedList, useRecs } from "../hooks";
import { displayTitle, isLike } from "../lib/format";

const DISCOVERY_COPY: Record<Discovery, { label: string; hint: string }> = {
  familiar: { label: "Crowd favourites", hint: "The setting validated on held-out data. Leans toward widely liked movies." },
  balanced: { label: "Balanced", hint: "Removes the extra push toward popular movies." },
  adventurous: { label: "Adventurous", hint: "Penalises popularity, so lesser-seen movies rise. Measured to cost little accuracy." },
  off_the_beaten_path: { label: "Deep cuts", hint: "Strongest push away from popular movies. Measured to cost some accuracy." },
};

function Shelf({ id, title, subtitle, query, onWhy, aside }: { id: string; title: string; subtitle?: React.ReactNode; query: ReturnType<typeof useRecs>; onWhy: (r: Rec) => void; aside?: React.ReactNode }) {
  return (
    <Row id={id} title={title} subtitle={subtitle} aside={aside}>
      {query.isLoading ? <SkeletonRow /> : query.isError ? <ErrorState error={query.error} retry={() => query.refetch()} />
        : query.data!.recommendations.length === 0 ? <p className="muted pad">Nothing to show for this combination.</p>
        : query.data!.recommendations.map((r) => <MovieCard key={r.id} movie={r} onWhy={onWhy} />)}
    </Row>
  );
}

export default function Discover() {
  const meta = useMeta();
  const rated = useRatedList();
  const [model, setModel] = useState<ModelKind>("hybrid");
  const [discovery, setDiscovery] = useState<Discovery>("familiar");
  const [genre, setGenre] = useState<string | null>(null);
  const [why, setWhy] = useState<Rec | null>(null);

  const topLikedGenre = useMemo(() => {
    const counts = new Map<string, number>();
    (rated.data ?? []).filter((m) => isLike(m.user_rating)).forEach((m) => m.genres.forEach((g) => counts.set(g, (counts.get(g) ?? 0) + 1)));
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }, [rated.data]);
  const activeGenre = genre ?? topLikedGenre ?? "Drama";

  const recs = useRecs({ limit: 20, model, discovery });
  const genreRecs = useRecs({ limit: 20, model, discovery, genre: activeGenre });
  const popular = useQuery({ queryKey: ["movies", "popular"], queryFn: () => api.movies({ sort: "popular", limit: 20 }) });
  const best = useQuery({ queryKey: ["movies", "rating"], queryFn: () => api.movies({ sort: "rating", limit: 20 }) });

  const cold = recs.data?.method === "popularity_fallback";
  const hero = !cold ? recs.data?.recommendations[0] : undefined;
  const because = hero?.explanation?.model_based?.because[0];

  return (
    <div className="page">
      <section className="hero" aria-labelledby="hero-h">
        {hero ? (
          <>
            <div className="hero-poster"><Poster movie={hero} /></div>
            <div className="hero-copy">
              <p className="hero-kicker">Your top pick</p>
              <h1 id="hero-h">{displayTitle(hero.title)}</h1>
              <p className="hero-meta">{hero.year}{hero.genres.length ? `, ${hero.genres.join(", ")}` : ""}</p>
              {because && <p className="hero-why"><span className="tag tag-model">From the ranking model</span> Mostly because you liked <Link to={`/movie/${because.movie_id}`}>{displayTitle(because.title)}</Link>.</p>}
              <div className="hero-actions">
                <Link className="btn primary" to={`/movie/${hero.id}`}>See details</Link>
                <button className="btn" onClick={() => setWhy(hero)}>Why this?</button>
              </div>
            </div>
          </>
        ) : (
          <div className="hero-copy wide">
            <p className="hero-kicker">Welcome to Reelmatch</p>
            <h1 id="hero-h">Tell it five movies you love. Get a screening list in seconds.</h1>
            <p className="lede">Your picks are folded into a trained recommender instantly; nothing waits for a retrain. Until then, you’re seeing the most-liked movies in the dataset.</p>
            <div className="hero-actions">
              <Link className="btn primary" to="/start">Pick your favourites</Link>
              <Link className="btn" to="/lab">See how it was tested</Link>
            </div>
          </div>
        )}
      </section>

      <section className="tuner" aria-label="Tune your recommendations">
        <fieldset>
          <legend>Ranking model</legend>
          <div className="seg" role="radiogroup">
            {([["hybrid", "Hybrid (default)"], ["als", "ALS only"]] as const).map(([v, l]) => (
              <label key={v} className={model === v ? "on" : ""}><input type="radio" name="model" checked={model === v} onChange={() => setModel(v)} />{l}</label>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={model === "als"}>
          <legend>Familiar to adventurous</legend>
          <div className="seg" role="radiogroup">
            {(meta.data?.discovery_levels ?? (Object.keys(DISCOVERY_COPY) as Discovery[])).map((d) => (
              <label key={d} className={discovery === d ? "on" : ""} title={DISCOVERY_COPY[d].hint}>
                <input type="radio" name="disc" checked={discovery === d} onChange={() => setDiscovery(d)} />{DISCOVERY_COPY[d].label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="tuner-note muted" aria-live="polite">
          {model === "als" ? "ALS only is served straight from the exact FAISS index." : DISCOVERY_COPY[discovery].hint}{" "}
          <Link to="/lab">What does this change?</Link>
        </p>
      </section>

      <Shelf id="for-you" title={cold ? "Most-liked to start with" : "Recommended for you"} query={recs} onWhy={setWhy}
        subtitle={cold ? "No personal signal yet. These are ranked purely by how many MovieLens users liked them." : recs.data ? `${recs.data.profile.liked} liked and ${recs.data.profile.rated - recs.data.profile.liked} lower-rated movies shape this list. Movies you rated are never shown.` : undefined} />

      <section className="genres" aria-labelledby="genre-h">
        <h2 id="genre-h" className="sr-only">Pick a genre</h2>
        <div className="chips" role="group" aria-label="Genre">
          {(meta.data?.genres ?? []).map((g) => (
            <button key={g} className={`chip ${g === activeGenre ? "on" : ""}`} aria-pressed={g === activeGenre} onClick={() => setGenre(g)}>{g}</button>
          ))}
        </div>
      </section>
      <Shelf id="by-genre" title={`Explore by genre: ${activeGenre}`} query={genreRecs} onWhy={setWhy}
        subtitle={genre === null && topLikedGenre ? "Starting from the genre you’ve liked most. Same model, restricted to this genre." : "The same ranking, restricted to this genre."} />

      <Row id="popular" title="Most-liked in MovieLens" subtitle={meta.data?.popularity_label ?? "Counts of 4-star-or-higher ratings"}>
        {popular.isLoading ? <SkeletonRow /> : popular.isError ? <ErrorState error={popular.error} retry={() => popular.refetch()} />
          : popular.data!.items.map((m) => <MovieCard key={m.id} movie={m} />)}
      </Row>
      <Row id="rated" title="Highly rated, widely seen" subtitle="Average MovieLens rating, damped so a handful of ratings can’t top the list.">
        {best.isLoading ? <SkeletonRow /> : best.isError ? <ErrorState error={best.error} retry={() => best.refetch()} />
          : best.data!.items.map((m) => <MovieCard key={m.id} movie={m} />)}
      </Row>
      <WhySheet rec={why} updateNote={recs.data?.update_note} onClose={() => setWhy(null)} />
    </div>
  );
}
