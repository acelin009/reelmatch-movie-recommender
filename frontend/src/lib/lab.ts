/** Types and helpers for /api/model-lab (the contents of artifacts/experiments.json + benchmark.json). */
export interface SystemMetrics {
  recall: number; precision: number; ndcg: number; hit: number; diversity: number; pop_pct: number; coverage: number;
  recall_ci95?: [number, number];
}
export interface Lab {
  generated_at_utc: string; runtime_seconds: number;
  environment: Record<string, string | number>;
  dataset: { name: string; users: number; movies: number; ratings: number };
  protocol: { k: number; like_threshold: number; split: string; tuning: string; candidates: string; relevance: string;
              metrics: Record<string, string>; caveats: string[] };
  split_sizes: Record<string, number>;
  chosen: { content_features: string; knn_shrink: number; als: Record<string, number>; hybrid_weights: Record<string, number> };
  tuning: Record<string, { config: Record<string, unknown>; val_recall: number }[]>;
  test: {
    users_evaluated: number; history_ratings: number; test_ratings: number;
    systems: Record<string, SystemMetrics>;
    by_bucket: Record<string, { users: number; recall: Record<string, number>; recall_ci95: Record<string, [number, number]> }>;
    paired_differences: Record<string, { mean_diff: number; ci95: [number, number] }>;
    seed_stability: { seed: number; als: number; hybrid: number }[];
  };
  discovery_tradeoff: Record<string, SystemMetrics & { popularity_weight: number }>;
  cold_start: Record<string, { users: number; users_with_a_like_in_first_k: number; mean_likes_in_first_k: number; systems: Record<string, SystemMetrics> }>;
  global_time_split: { test_cutoff_date_utc: string; users_evaluated: number; train_ratings: number; test_ratings: number;
                       share_of_test_likes_on_movies_with_zero_training_likes: number; systems: Record<string, SystemMetrics> };
  faiss: { items: number; dims: number; queries: number; flat_top10_identical_to_numpy: number; hnsw_top10_overlap_with_exact: number;
           search_only_latency_ms: Record<string, { p50_ms: number; p95_ms: number }>; note: string };
  latency: null | { measured_at_utc: string; setup: { client: string; server: string; machine: string; note: string };
                    endpoints: Record<string, { path: string; requests: number; warmup_requests: number; p50_ms: number; p95_ms: number }> };
}

export const SYSTEM_LABEL: Record<string, string> = {
  popularity: "Popularity", content: "Content (title + genres)", item_knn: "Item-kNN", als: "ALS (tuned)",
  hybrid: "Hybrid (final)", als_fold_in: "ALS via fold-in", v1_als_untuned: "ALS, v1 settings",
};

export type Verdict = "better" | "worse" | "inconclusive";
/** A paired-bootstrap difference is only called a difference when its 95% interval excludes zero. */
export function verdict(d: { mean_diff: number; ci95: [number, number] }): Verdict {
  if (d.ci95[0] > 0) return "better";
  if (d.ci95[1] < 0) return "worse";
  return "inconclusive";
}
