import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { MovieCard } from "../components/MovieCard";
import { Poster } from "../components/Poster";
import { RatingInput } from "../components/RatingInput";
import { Empty, ErrorState, SkeletonRow } from "../components/States";
import { Row } from "../components/Row";
import { useRate, useRatingMap } from "../hooks";
import { compact, displayTitle, pct } from "../lib/format";

export default function MovieDetail() {
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const movie = useQuery({ queryKey: ["movie", id], queryFn: () => api.movie(id), enabled: valid, retry: false });
  const similar = useQuery({ queryKey: ["similar", id], queryFn: () => api.similar(id), enabled: valid && movie.isSuccess });
  const mine = useRatingMap()[id] ?? null;
  const rate = useRate();
  if (!valid || (movie.isError && (movie.error as { status?: number }).status === 404))
    return <div className="page"><Empty title="Movie not found" action={<Link className="btn" to="/browse">Browse movies</Link>}>That title isn’t in this catalog.</Empty></div>;
  if (movie.isLoading) return <div className="page"><SkeletonRow count={1} /></div>;
  if (movie.isError) return <div className="page"><ErrorState error={movie.error} retry={() => movie.refetch()} /></div>;
  const m = movie.data!;
  const title = displayTitle(m.title);
  return (
    <div className="page detail">
      <div className="detail-head">
        <div className="detail-poster"><Poster movie={m} /></div>
        <div className="detail-copy">
          <p className="muted"><Link to="/browse">Browse</Link> / {m.genres[0] ?? "Movie"}</p>
          <h1>{title}</h1>
          <p className="hero-meta">{m.year ?? "Year unknown"}</p>
          <div className="chips static" aria-label="Genres">{m.genres.length ? m.genres.map((g) => <Link key={g} className="chip" to={`/browse?genre=${encodeURIComponent(g)}`}>{g}</Link>) : <span className="muted">No genres listed</span>}</div>
          <dl className="facts">
            <div><dt>MovieLens average</dt><dd>{m.avg_rating === null ? "No ratings" : `★ ${m.avg_rating.toFixed(2)}`}</dd></div>
            <div><dt>Ratings</dt><dd>{compact(m.n_ratings)}</dd></div>
            <div><dt>Rated 4★ or more</dt><dd>{m.n_ratings ? `${pct(m.n_likes / m.n_ratings, 0)} (${compact(m.n_likes)})` : "None"}</dd></div>
          </dl>
          <div className="rate-box">
            <p id="rate-label"><strong>Your rating</strong> <span className="muted">{mine === null ? "Not rated yet. Rating updates your picks right away." : mine >= 4 ? "Counts as a like." : "Hidden from your picks; not counted as a like."}</span></p>
            <RatingInput size="lg" value={mine} label={`Your rating for ${title}`} onChange={(v) => rate.mutate({ movie: m, stars: v })} />
            {rate.isError && <p className="error-text" role="alert">Couldn’t save that rating. Try again.</p>}
          </div>
        </div>
      </div>
      <Row id="similar" title="Movies with similar taste vectors"
        subtitle={similar.data?.reliable ? "Nearest neighbours of this movie’s ALS vector (cosine similarity, exact FAISS search). People who like one tend to like the other; this is not a plot or genre match." : undefined}>
        {similar.isLoading ? <SkeletonRow /> : similar.isError ? <ErrorState error={similar.error} retry={() => similar.refetch()} />
          : similar.data && !similar.data.reliable ? <p className="muted pad">{similar.data.note}</p>
          : similar.data!.items.map((s) => <div key={s.id} className="with-sim"><MovieCard movie={s} /><span className="sim" title="Cosine similarity of ALS movie vectors">{s.similarity.toFixed(2)} similar</span></div>)}
      </Row>
    </div>
  );
}
