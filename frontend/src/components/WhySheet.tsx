import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import type { Rec } from "../api";
import { displayTitle, pct } from "../lib/format";

/** Native <dialog>: focus is trapped, Esc closes, and focus returns to the trigger. */
export function WhySheet({ rec, updateNote, onClose }: { rec: Rec | null; updateNote?: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (rec && !d.open) d.showModal();
    if (!rec && d.open) d.close();
  }, [rec]);
  const ex = rec?.explanation;
  const max = Math.max(0.001, ...(ex?.model_based?.signals.map((s) => Math.abs(s.contribution)) ?? [0]));
  return (
    <dialog ref={ref} className="sheet" aria-labelledby="why-title" onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {rec && (
        <div className="sheet-inner">
          <header>
            <h2 id="why-title">Why “{displayTitle(rec.title)}”?</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close explanation">✕</button>
          </header>
          {ex?.summary && <p>{ex.summary}</p>}
          {ex?.model_based && (
            <section className="why-block model">
              <h3><span className="tag tag-model">From the ranking model</span></h3>
              <p className="muted">{ex.model_based.description}</p>
              {ex.model_based.because.length > 0 && (
                <>
                  <h4>Your movies that pushed it up</h4>
                  <ul className="because">
                    {ex.model_based.because.map((b) => (
                      <li key={b.movie_id}>
                        <Link to={`/movie/${b.movie_id}`} onClick={onClose}>{displayTitle(b.title)}</Link>
                        <span className="bar" aria-hidden><i style={{ width: `${Math.round(b.share * 100)}%` }} /></span>
                        <span className="num">{Math.round(b.share * 100)}%</span>
                      </li>
                    ))}
                  </ul>
                  <p className="fine">Shares are among the top three; they are parts of this movie’s score, not probabilities.</p>
                </>
              )}
              <h4>What the score is made of</h4>
              <ul className="signals">
                {ex.model_based.signals.map((s) => (
                  <li key={s.name}>
                    <span>{s.label}</span>
                    <span className="bar signed" aria-hidden><i className={s.contribution < 0 ? "neg" : ""} style={{ width: `${Math.round((Math.abs(s.contribution) / max) * 100)}%` }} /></span>
                    <span className="num">{s.contribution > 0 ? "+" : ""}{s.contribution.toFixed(1)}</span>
                  </li>
                ))}
              </ul>
              <p className="fine">Units are standard deviations above this movie’s average score for you, times the blend weight (validated on held-out data, not hand-picked).</p>
            </section>
          )}
          {ex?.heuristic && (
            <section className="why-block heuristic">
              <h3><span className="tag tag-heuristic">Simple genre check · not used for ranking</span></h3>
              <p>
                Shares {ex.heuristic.genres.join(", ")} with {ex.heuristic.liked_movies_sharing} of the movies you liked.
              </p>
              <p className="fine">{ex.heuristic.description}</p>
            </section>
          )}
          {!ex?.model_based && <p className="muted">There is no personal signal yet. Rate a few movies 4 stars or higher to get a real explanation.</p>}
          <footer className="fine">Score: {rec.score.toFixed(2)} · rank {rec.rank}.{updateNote ? ` ${updateNote}` : ""} Liked by more MovieLens users than {pct(rec.pop_pct / 100, 0)} of the catalog.</footer>
        </div>
      )}
    </dialog>
  );
}
