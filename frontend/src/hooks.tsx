import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type Discovery, type ModelKind, type Movie, type RecResponse } from "./api";
import { Empty } from "./components/States";

const USER_KEY = "reelmatch.userId";
const ONBOARDED_KEY = "reelmatch.onboarded";

interface Session {
  userId: string;
  onboarded: boolean;
  finishOnboarding: () => void;
  resetProfile: () => Promise<void>;
}
const SessionCtx = createContext<Session | null>(null);

/** Creates (or restores) an anonymous demo user stored in the backend's SQLite file. The id lives in localStorage. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [userId, setUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem(ONBOARDED_KEY) === "1");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = localStorage.getItem(USER_KEY);
        if (saved) {
          try { await api.getUser(saved); if (!cancelled) { setUserId(saved); return; } }
          catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; }
        }
        const u = await api.createUser();
        localStorage.setItem(USER_KEY, u.id);
        if (!cancelled) setUserId(u.id);
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : "Something went wrong"); }
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  const finishOnboarding = useCallback(() => { localStorage.setItem(ONBOARDED_KEY, "1"); setOnboarded(true); }, []);
  const resetProfile = useCallback(async () => {
    if (userId) await api.deleteUser(userId).catch(() => undefined);
    const u = await api.createUser();
    localStorage.setItem(USER_KEY, u.id);
    localStorage.removeItem(ONBOARDED_KEY);
    setOnboarded(false);
    qc.clear();
    setUserId(u.id);
  }, [userId, qc]);

  const value = useMemo(() => (userId ? { userId, onboarded, finishOnboarding, resetProfile } : null), [userId, onboarded, finishOnboarding, resetProfile]);
  if (error) {
    return (
      <div className="boot">
        <Empty title="The API isn't reachable" tone="error"
          action={<button className="btn" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Try again</button>}>
          {error} Start it with <code>python -m uvicorn app:app --port 8000</code> in the project folder.
        </Empty>
      </div>
    );
  }
  if (!value) return <div className="boot" role="status" aria-live="polite"><span className="spinner" aria-hidden /> Warming up the projector…</div>;
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession(): Session {
  const v = useContext(SessionCtx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

export const useMeta = () => useQuery({ queryKey: ["meta"], queryFn: api.meta, staleTime: Infinity });

export function useRatedList() {
  const { userId } = useSession();
  return useQuery({ queryKey: ["ratings", userId], queryFn: () => api.ratings(userId).then((r) => r.items), staleTime: 60_000 });
}

/** movieId -> stars */
export function useRatingMap(): Record<number, number> {
  const { data } = useRatedList();
  return useMemo(() => Object.fromEntries((data ?? []).map((m) => [m.id, m.user_rating])), [data]);
}

export function useRate() {
  const { userId } = useSession();
  const qc = useQueryClient();
  const key = ["ratings", userId];
  type Rated = (Movie & { user_rating: number })[];
  return useMutation({
    mutationFn: async ({ movie, stars }: { movie: Movie; stars: number | null }): Promise<void> => {
      if (stars === null) {
        try { await api.unrate(userId, movie.id); } catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; }
      } else {
        await api.rate(userId, movie.id, stars);
      }
    },
    onMutate: async ({ movie, stars }): Promise<{ prev: Rated | undefined }> => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Rated>(key);
      const rest = (prev ?? []).filter((m) => m.id !== movie.id);
      qc.setQueryData<Rated>(key, stars === null ? rest : [{ ...movie, user_rating: stars }, ...rest]);   // optimistic
      return { prev };
    },
    onError: (_e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(key, ctx.prev); },
    onSettled: () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["recs"] }); },
  });
}

export interface RecOptions { limit?: number; model?: ModelKind; discovery?: Discovery; genre?: string; explain?: boolean }
export function useRecs(opts: RecOptions, enabled = true) {
  const { userId } = useSession();
  return useQuery<RecResponse>({
    queryKey: ["recs", userId, opts], queryFn: () => api.recs(userId, opts),
    enabled, placeholderData: keepPreviousData, staleTime: 60_000,
  });
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
