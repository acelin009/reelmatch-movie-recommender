import { Link } from "react-router-dom";
import { MovieCard } from "../components/MovieCard";
import { Empty, ErrorState, SkeletonRow } from "../components/States";
import { useRatedList, useSession } from "../hooks";
import { isLike } from "../lib/format";

export default function MyRatings() {
  const { resetProfile } = useSession();
  const q = useRatedList();
  const items = q.data ?? [];
  const liked = items.filter((m) => isLike(m.user_rating));
  const lower = items.filter((m) => !isLike(m.user_rating));
  return (
    <div className="page">
      <div className="titlebar">
        <h1>My ratings</h1>
        <div className="row-actions">
          <Link className="btn" to="/start">Add more picks</Link>
          <button className="btn danger" disabled={items.length === 0}
            onClick={() => { if (window.confirm("Delete this demo profile and all its ratings? This can’t be undone.")) void resetProfile(); }}>Reset profile</button>
        </div>
      </div>
      <p className="lede">Stored in a local SQLite file on the server, tied to this browser by a random id. There is no account, email or password.</p>
      {q.isLoading ? <SkeletonRow count={6} /> : q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : items.length === 0 ? <Empty title="No ratings yet" action={<Link className="btn primary" to="/start">Pick some movies</Link>}>Your recommendations are generic until you rate a few movies 4 stars or higher.</Empty>
        : (
          <>
            <h2>Liked ({liked.length})</h2>
            <p className="muted">These are the only ratings the model uses as positive signal.</p>
            <div className="grid" role="list">{liked.map((m) => <MovieCard key={m.id} movie={m} />)}</div>
            {lower.length > 0 && (
              <>
                <h2>Rated below 4 stars ({lower.length})</h2>
                <p className="muted">Kept out of your recommendations, but not used as a “dislike” signal: the model only learns from likes.</p>
                <div className="grid" role="list">{lower.map((m) => <MovieCard key={m.id} movie={m} />)}</div>
              </>
            )}
          </>
        )}
    </div>
  );
}
