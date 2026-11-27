import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "../api";
import { MovieCard } from "../components/MovieCard";
import { Empty, ErrorState, SkeletonRow } from "../components/States";
import { useDebounced, useMeta } from "../hooks";

const SORTS = [["popular", "Most liked"], ["rating", "Highest rated"], ["year", "Newest"], ["title", "Title A to Z"]] as const;

export default function Browse() {
  const meta = useMeta();
  const [params, setParams] = useSearchParams();
  const urlQ = params.get("q") ?? "";
  const genre = params.get("genre") ?? "";
  const sort = params.get("sort") ?? "popular";
  const [text, setText] = useState(urlQ);
  useEffect(() => setText(urlQ), [urlQ]);                 // header search updates the URL
  const dq = useDebounced(text.trim(), 250);
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); setParams(p, { replace: true }); };
  useEffect(() => { if (dq !== urlQ) set("q", dq); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [dq]);

  const q = useInfiniteQuery({
    queryKey: ["browse", urlQ, genre, sort],
    queryFn: ({ pageParam }) => api.movies({ q: urlQ, genre, sort, limit: 24, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.offset + last.limit < last.total ? last.offset + last.limit : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const total = q.data?.pages[0]?.total;
  return (
    <div className="page">
      <h1>Browse the catalog</h1>
      <div className="filters">
        <div className="field grow">
          <label htmlFor="browse-q">Title</label>
          <input id="browse-q" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search titles" />
        </div>
        <div className="field">
          <label htmlFor="browse-sort">Sort by</label>
          <select id="browse-sort" value={sort} onChange={(e) => set("sort", e.target.value)}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
      </div>
      <div className="chips" role="group" aria-label="Filter by genre">
        <button className={`chip ${genre === "" ? "on" : ""}`} aria-pressed={genre === ""} onClick={() => set("genre", "")}>All genres</button>
        {(meta.data?.genres ?? []).map((g) => <button key={g} className={`chip ${genre === g ? "on" : ""}`} aria-pressed={genre === g} onClick={() => set("genre", g)}>{g}</button>)}
      </div>
      <p className="muted result-count" aria-live="polite">{total === undefined ? "" : `${total.toLocaleString()} ${total === 1 ? "movie" : "movies"}`}</p>
      {q.isLoading ? <SkeletonRow count={8} /> : q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} />
        : items.length === 0 ? <Empty title="No movies match" action={<button className="btn" onClick={() => setParams({})}>Clear filters</button>}>Try a shorter title or remove the genre filter.</Empty>
        : <div className="grid" role="list">{items.map((m) => <MovieCard key={m.id} movie={m} />)}</div>}
      {q.hasNextPage && <div className="center"><button className="btn" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{q.isFetchingNextPage ? "Loading…" : "Show more"}</button></div>}
    </div>
  );
}
