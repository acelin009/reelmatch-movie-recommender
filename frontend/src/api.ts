export interface Movie {
  id: number; title: string; year: number | null; genres: string[];
  n_ratings: number; n_likes: number; avg_rating: number | null; pop_pct: number;
}
export interface Because { movie_id: number; title: string; share: number }
export interface Signal { name: string; label: string; weight: number; contribution: number }
export interface Explanation {
  summary?: string;
  model_based: null | { source: "ranking_model"; description: string; because: Because[]; signals: Signal[] };
  heuristic: null | { source: "genre_overlap"; genres: string[]; liked_movies_sharing: number; description: string };
}
export interface Rec extends Movie { rank: number; score: number; explanation?: Explanation }
export interface RecResponse {
  user_id: string; method: "hybrid" | "als" | "popularity" | "popularity_fallback"; retrieval: string;
  weights: Record<string, number>;
  profile: { rated: number; liked: number; strength: "none" | "starting" | "growing" | "solid" };
  update_note: string; recommendations: Rec[];
}
export interface SearchResponse { total: number; offset: number; limit: number; items: Movie[] }
export interface SimilarResponse {
  movie_id: number; reliable: boolean; note?: string; metric?: string;
  items: (Movie & { similarity: number })[];
}
export interface Meta {
  genres: string[]; discovery_levels: Discovery[]; movies: number; posters_enabled: boolean; popularity_label: string;
  manifest: { built_at_utc: string; trained_on: string; faiss_index: string };
}
export type Discovery = "familiar" | "balanced" | "adventurous" | "off_the_beaten_path";
export type ModelKind = "hybrid" | "als";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError(0, "Can't reach the API. Is the backend running on port 8000?");
  }
  if (!res.ok) {
    let detail = res.statusText;
    try { const j = await res.json(); detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch { /* keep status text */ }
    throw new ApiError(res.status, detail);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") p.set(k, String(v)); });
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const api = {
  meta: () => request<Meta>("/api/meta"),
  movies: (p: { q?: string; genre?: string; sort?: string; limit?: number; offset?: number }) =>
    request<SearchResponse>(`/api/movies${qs(p)}`),
  movie: (id: number) => request<Movie>(`/api/movies/${id}`),
  similar: (id: number) => request<SimilarResponse>(`/api/movies/${id}/similar`),
  createUser: (name = "Guest") => request<{ id: string; name: string }>("/api/users", { method: "POST", body: JSON.stringify({ name }) }),
  getUser: (id: string) => request<{ id: string; ratings: number }>(`/api/users/${id}`),
  deleteUser: (id: string) => request<void>(`/api/users/${id}`, { method: "DELETE" }),
  ratings: (id: string) => request<{ items: (Movie & { user_rating: number })[] }>(`/api/users/${id}/ratings`),
  rate: (id: string, movie: number, rating: number) =>
    request<{ movie_id: number; rating: number }>(`/api/users/${id}/ratings/${movie}`, { method: "PUT", body: JSON.stringify({ rating }) }),
  unrate: (id: string, movie: number) => request<void>(`/api/users/${id}/ratings/${movie}`, { method: "DELETE" }),
  recs: (id: string, p: { limit?: number; model?: ModelKind; discovery?: Discovery; genre?: string; explain?: boolean }) =>
    request<RecResponse>(`/api/users/${id}/recommendations${qs(p)}`),
  poster: (movieId: number) => request<{ url: string; attribution: string }>(`/api/poster/${movieId}`),
  modelLab: () => request<unknown>("/api/model-lab"),
};
