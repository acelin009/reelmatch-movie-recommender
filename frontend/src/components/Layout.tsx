import { useState, type FormEvent } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useMeta, useRatingMap } from "../hooks";
import { isLike } from "../lib/format";

function Logo() {
  return (
    <span className="logo">
      <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden><rect width="32" height="32" rx="9" fill="var(--panel)" /><path d="M11 8.5l13 7.5-13 7.5z" fill="var(--beam)" /></svg>
      <span>Reelmatch</span>
    </span>
  );
}

export function Layout() {
  const nav = useNavigate();
  const loc = useLocation();
  const meta = useMeta();
  const liked = Object.values(useRatingMap()).filter(isLike).length;
  const [q, setQ] = useState("");
  const submit = (e: FormEvent) => { e.preventDefault(); nav(q.trim() ? `/browse?q=${encodeURIComponent(q.trim())}` : "/browse"); };
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <div className="atmosphere" aria-hidden><i className="beam" /><i className="grain" /></div>
      <header className="topbar">
        <NavLink to="/" aria-label="Reelmatch home"><Logo /></NavLink>
        <nav className="nav" aria-label="Primary">
          <NavLink to="/" end>Discover</NavLink>
          <NavLink to="/browse">Browse</NavLink>
          <NavLink to="/lab">Model Lab</NavLink>
          <NavLink to="/ratings">My ratings</NavLink>
        </nav>
        <form className="search" role="search" onSubmit={submit}>
          <label htmlFor="global-search" className="sr-only">Search movies by title</label>
          <input id="global-search" type="search" placeholder="Search titles" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <NavLink to="/start" className="chip taste" aria-label={`Your taste profile: ${liked} liked movies. Edit picks`}>
          <span className="dots" aria-hidden>{[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < Math.min(5, liked) ? "on" : ""} />)}</span>
          {liked === 0 ? "Pick movies" : `${liked} liked`}
        </NavLink>
      </header>
      <main id="main" tabIndex={-1}>
        {/* Enter-only transition. (AnimatePresence "wait" makes the exiting page's <Outlet/> render the NEW route, mounting it twice.) */}
        <motion.div key={loc.pathname} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          <Outlet />
        </motion.div>
      </main>
      <footer className="footer">
        <p>
          Movie data: <a href="https://grouplens.org/datasets/movielens/" target="_blank" rel="noreferrer">MovieLens ml-latest-small</a> (GroupLens Research, University of Minnesota; ratings from 1996 to 2018).
          Used for non-commercial research and demonstration. This project is not endorsed by GroupLens and is not affiliated with any streaming service.
        </p>
        <p>Posters are generated from each movie’s title and genre. {meta.data?.posters_enabled && "Real posters: this product uses the TMDB API but is not endorsed or certified by TMDB."}</p>
      </footer>
    </>
  );
}
