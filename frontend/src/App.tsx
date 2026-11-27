import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { Layout } from "./components/Layout";
import { Empty } from "./components/States";
import { useRatedList, useSession } from "./hooks";
import Discover from "./pages/Discover";
import Browse from "./pages/Browse";
import MovieDetail from "./pages/MovieDetail";
import MyRatings from "./pages/MyRatings";
import Start from "./pages/Start";

const ModelLab = lazy(() => import("./pages/ModelLab"));

/** First visit with no ratings goes to onboarding once; after that Discover is always reachable. */
function Home() {
  const { onboarded } = useSession();
  const rated = useRatedList();
  if (!onboarded && rated.isPending) return <div className="page" role="status" aria-live="polite"><span className="spinner" aria-hidden /> Loading your profile…</div>;
  if (!onboarded && rated.isSuccess && rated.data.length === 0) return <Navigate to="/start" replace />;
  return <Discover />;
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="start" element={<Start />} />
          <Route path="browse" element={<Browse />} />
          <Route path="movie/:id" element={<MovieDetail />} />
          <Route path="ratings" element={<MyRatings />} />
          <Route path="lab" element={<Suspense fallback={<div className="page" role="status">Loading…</div>}><ModelLab /></Suspense>} />
          <Route path="*" element={<div className="page"><Empty title="Page not found" /></div>} />
        </Route>
      </Routes>
    </MotionConfig>
  );
}
