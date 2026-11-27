import { memo } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import type { Movie, Rec } from "../api";
import { compact, displayTitle } from "../lib/format";
import { useRate, useRatingMap } from "../hooks";
import { Poster } from "./Poster";
import { RatingInput } from "./RatingInput";

interface Props { movie: Movie | Rec; onWhy?: (rec: Rec) => void; showRating?: boolean }

export const MovieCard = memo(function MovieCard({ movie, onWhy, showRating = true }: Props) {
  const ratings = useRatingMap();
  const rate = useRate();
  const mine = ratings[movie.id] ?? null;
  const rec = "explanation" in movie && movie.explanation ? (movie as Rec) : null;
  const title = displayTitle(movie.title);
  return (
    <motion.article className="card" whileHover={{ y: -4 }} transition={{ type: "spring", stiffness: 400, damping: 30 }} role="listitem">
      <Link to={`/movie/${movie.id}`} className="card-poster" aria-label={`${title}${movie.year ? `, ${movie.year}` : ""}: open details`}>
        <Poster movie={movie} />
        {mine !== null && <span className="badge-mine" aria-label={`You rated ${mine} stars`}>★ {mine}</span>}
      </Link>
      <div className="card-body">
        <h3 className="card-title"><Link to={`/movie/${movie.id}`}>{title}</Link></h3>
        <p className="card-meta">{movie.year ?? "Year unknown"}{movie.genres.length ? `, ${movie.genres.slice(0, 2).join(", ")}` : ""}</p>
        {movie.avg_rating !== null && <p className="card-stat" title="Average of MovieLens users' ratings">MovieLens ★ {movie.avg_rating.toFixed(1)} from {compact(movie.n_ratings)}</p>}
        {showRating && <RatingInput size="sm" value={mine} label={`Rate ${title}`} onChange={(v) => rate.mutate({ movie, stars: v })} />}
        {rec && onWhy && <button className="why-btn" onClick={() => onWhy(rec)}>Why this?</button>}
      </div>
    </motion.article>
  );
});
