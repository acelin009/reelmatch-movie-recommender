import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Empty, ErrorState } from "../components/States";
import { SYSTEM_LABEL, verdict, type Lab, type SystemMetrics } from "../lib/lab";
import { pct } from "../lib/format";

type MetricKey = "recall" | "ndcg" | "precision" | "hit";
const METRICS: { key: MetricKey; label: string }[] = [
  { key: "recall", label: "Recall@10" }, { key: "ndcg", label: "NDCG@10" }, { key: "precision", label: "Precision@10" }, { key: "hit", label: "Hit rate@10" },
];
const ORDER = ["popularity", "content", "item_knn", "v1_als_untuned", "als", "hybrid"];
const pts = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)} pts`;

function Stub({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "final" }) {
  return (
    <div className={`stub ${tone ?? ""}`}>
      <div className="stub-main"><p className="stub-label">{label}</p><p className="stub-value">{value}</p></div>
      <div className="stub-tear" aria-hidden />
      <p className="stub-sub">{sub}</p>
    </div>
  );
}

function Bars({ rows, max, ci }: { rows: { key: string; label: string; value: number; ci?: [number, number]; final?: boolean }[]; max: number; ci?: boolean }) {
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.key} className={r.final ? "final" : ""}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track" aria-hidden>
            <i style={{ width: `${(r.value / max) * 100}%` }} />
            {ci && r.ci && <b style={{ left: `${(r.ci[0] / max) * 100}%`, width: `${((r.ci[1] - r.ci[0]) / max) * 100}%` }} />}
          </span>
          <span className="bar-num">{pct(r.value)}{ci && r.ci ? <small> ({pct(r.ci[0])} to {pct(r.ci[1])})</small> : null}</span>
        </li>
      ))}
    </ul>
  );
}

const PIPELINE = [
  { id: "data", title: "Ratings", short: "MovieLens", body: (l: Lab) => `${l.dataset.ratings.toLocaleString()} ratings by ${l.dataset.users} people on ${l.dataset.movies.toLocaleString()} movies. A rating of ${l.protocol.like_threshold} stars or more counts as a “like”. Everything else is unobserved, not a dislike.` },
  { id: "split", title: "Split by time", short: "Train / validate / test", body: (l: Lab) => `${l.protocol.split} That gave ${l.split_sizes.train.toLocaleString()} training, ${l.split_sizes.validation.toLocaleString()} validation and ${l.split_sizes.test.toLocaleString()} test ratings.` },
  { id: "models", title: "Three signals", short: "ALS, item-kNN, content", body: () => "ALS learns a taste vector per person and per movie from likes. Item-kNN scores a movie by how often its fans also liked the movies you liked. Content compares title and genre words. Popularity is a fourth, simple signal." },
  { id: "blend", title: "Blend", short: "Weights from validation", body: (l: Lab) => `Each signal is standardised per user and added with weights picked on the validation split only: ${Object.entries(l.chosen.hybrid_weights).map(([k, v]) => `${k} ${v}`).join(", ")}.` },
  { id: "serve", title: "Serve + fold in", short: "No retrain for you", body: (l: Lab) => `The app takes your liked movies, solves one small least-squares problem for your taste vector (“fold-in”) with the movie vectors frozen, scores the catalog, hides what you’ve rated, and returns the top 10. Movie vectors live in an exact FAISS index (${l.faiss.items.toLocaleString()} movies × ${l.faiss.dims} dimensions).` },
];

function Pipeline({ lab }: { lab: Lab }) {
  const [i, setI] = useState(0);
  return (
    <div className="pipeline">
      <div className="steps" role="tablist" aria-label="Recommendation pipeline">
        {PIPELINE.map((s, n) => (
          <button key={s.id} role="tab" id={`tab-${s.id}`} aria-selected={i === n} aria-controls="pipe-panel" tabIndex={i === n ? 0 : -1}
            className={i === n ? "on" : ""} onClick={() => setI(n)}
            onKeyDown={(e) => { if (e.key === "ArrowRight") setI((n + 1) % PIPELINE.length); if (e.key === "ArrowLeft") setI((n + PIPELINE.length - 1) % PIPELINE.length); }}>
            <strong>{s.title}</strong><span>{s.short}</span>
          </button>
        ))}
      </div>
      <div id="pipe-panel" role="tabpanel" aria-labelledby={`tab-${PIPELINE[i].id}`} className="pipe-panel"><p>{PIPELINE[i].body(lab)}</p></div>
      <div className="update-table">
        <div><h4>Updates the moment you rate a movie</h4><ul><li>Your taste vector (ALS fold-in)</li><li>Item-kNN and content scores from your likes</li><li>Your list and its explanations</li></ul></div>
        <div><h4>Needs a rebuild (<code>python -m recsys.build</code>)</h4><ul><li>Movie vectors and item-to-item similarities</li><li>Popularity counts and everyone else’s recommendations</li><li>All numbers on this page (<code>python -m recsys.experiment</code>)</li></ul></div>
      </div>
    </div>
  );
}

function ColdChart({ lab, metric }: { lab: Lab; metric: MetricKey }) {
  const ks = Object.keys(lab.cold_start).map(Number).sort((a, b) => a - b);
  const names = ["popularity", "item_knn", "als", "hybrid"];
  const colors: Record<string, string> = { popularity: "var(--muted)", item_knn: "var(--violet)", als: "var(--teal)", hybrid: "var(--beam)" };
  const val = (n: string, k: number) => lab.cold_start[String(k)].systems[n][metric];
  const all = names.flatMap((n) => ks.map((k) => val(n, k)));
  const maxY = Math.max(...all) * 1.15, minY = 0;
  const W = 560, H = 260, P = { l: 48, r: 20, t: 16, b: 40 };
  const x = (k: number) => P.l + ((ks.indexOf(k)) / (ks.length - 1)) * (W - P.l - P.r);
  const y = (v: number) => H - P.b - ((v - minY) / (maxY - minY)) * (H - P.t - P.b);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`New-user ${METRICS.find((m) => m.key === metric)!.label} by number of ratings known`}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(maxY * t)} y2={y(maxY * t)} className="grid-line" /><text x={P.l - 8} y={y(maxY * t) + 4} textAnchor="end" className="axis">{pct(maxY * t, 0)}</text></g>)}
        {ks.map((k) => <text key={k} x={x(k)} y={H - 14} textAnchor="middle" className="axis">{k} ratings</text>)}
        {names.map((n) => (
          <g key={n}>
            <polyline fill="none" stroke={colors[n]} strokeWidth={n === "hybrid" ? 3 : 2} strokeDasharray={n === "popularity" ? "5 4" : undefined} points={ks.map((k) => `${x(k)},${y(val(n, k))}`).join(" ")} />
            {ks.map((k) => <circle key={k} cx={x(k)} cy={y(val(n, k))} r="4" fill={colors[n]}><title>{`${SYSTEM_LABEL[n]}, first ${k} ratings: ${pct(val(n, k), 2)}`}</title></circle>)}
          </g>
        ))}
      </svg>
      <figcaption>
        <span className="legend">{names.map((n) => <span key={n}><i style={{ background: colors[n] }} />{SYSTEM_LABEL[n]}</span>)}</span>
        Held-out users, scored from only their first k ratings by a model that never saw them. Popularity ignores the user, so it is flat. Users with at least one like among their first k: {ks.map((k) => `k=${k}: ${lab.cold_start[String(k)].users_with_a_like_in_first_k} of ${lab.cold_start[String(k)].users}`).join("; ")}.
      </figcaption>
    </figure>
  );
}

function Section({ id, title, children, intro }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return <section className="lab-section" aria-labelledby={id}><h2 id={id}>{title}</h2>{intro && <p className="lede">{intro}</p>}{children}</section>;
}

function Table({ head, rows }: { head: string[]; rows: (string | number | ReactNode)[][] }) {
  return (
    <div className="table-wrap"><table><thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
  );
}

export default function ModelLab() {
  const q = useQuery({ queryKey: ["lab"], queryFn: () => api.modelLab() as Promise<Lab>, staleTime: Infinity, retry: false });
  const [metric, setMetric] = useState<MetricKey>("recall");
  const [protocol, setProtocol] = useState<"user" | "global">("user");
  if (q.isLoading) return <div className="page"><p role="status">Loading results…</p></div>;
  if (q.isError) {
    const status = (q.error as { status?: number }).status;
    return <div className="page">{status === 404
      ? <Empty title="No experiment results yet" action={<button className="btn" onClick={() => q.refetch()}>Check again</button>}>Run <code>python -m recsys.experiment</code> in the project folder, then reload.</Empty>
      : <ErrorState error={q.error} retry={() => q.refetch()} />}</div>;
  }
  const lab = q.data!;
  const t = lab.test, sys = t.systems;
  const mLabel = METRICS.find((m) => m.key === metric)!.label;
  const rows = ORDER.filter((k) => sys[k]).map((k) => ({ key: k, label: SYSTEM_LABEL[k], value: sys[k][metric], ci: metric === "recall" ? sys[k].recall_ci95 : undefined, final: k === "hybrid" }));
  const gsys = lab.global_time_split.systems;
  const growsAll = ["popularity", "content", "item_knn", "als", "hybrid"].map((k) => ({ key: k, label: SYSTEM_LABEL[k], value: gsys[k][metric], ci: metric === "recall" ? gsys[k].recall_ci95 : undefined, final: k === "hybrid" }));
  const max = Math.max(...rows.map((r) => r.ci?.[1] ?? r.value), ...growsAll.map((r) => r.ci?.[1] ?? r.value)) * 1.05;
  const dHA = t.paired_differences.hybrid_minus_als, dAP = t.paired_differences.als_minus_popularity, dTV = t.paired_differences.als_minus_v1_als_untuned, dHK = t.paired_differences.hybrid_minus_item_knn;
  const word = (d: typeof dHA) => ({ better: "better", worse: "worse", inconclusive: "not distinguishable from" }[verdict(d)]);
  const seeds = t.seed_stability;
  const sd = (xs: number[]) => { const m = xs.reduce((a, b) => a + b) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };
  const buckets = Object.entries(t.by_bucket);
  const showSys = ["popularity", "item_knn", "als", "hybrid"];
  const bucketsAll = buckets.every(([, v]) => v.recall.hybrid > v.recall.als);
  const coldAll = Object.values(lab.cold_start).every((c) => c.systems.hybrid.recall > c.systems.als.recall);
  const seedsAll = seeds.every((x) => x.hybrid > x.als);
  const hybridCiOverlapsAls = sys.hybrid.recall_ci95![0] < sys.als.recall_ci95![1];
  const globalBest = Object.entries(gsys).sort((a, b) => b[1].recall - a[1].recall)[0];
  const personalPop = ["item_knn", "als", "hybrid"].map((k) => sys[k].pop_pct);
  const cs = lab.cold_start, ks = Object.keys(cs).map(Number).sort((a, b) => a - b), kLo = String(ks[0]), kHi = String(ks[ks.length - 1]);
  const gapLo = cs[kLo].systems.hybrid[metric] - cs[kLo].systems.popularity[metric], gapHi = cs[kHi].systems.hybrid[metric] - cs[kHi].systems.popularity[metric];
  const sysRow = (k: string, s: SystemMetrics) => [SYSTEM_LABEL[k], pct(s.recall), pct(s.ndcg), pct(s.coverage), s.diversity.toFixed(2), s.pop_pct.toFixed(1)];
  return (
    <div className="page lab">
      <header className="lab-head">
        <h1>Model Lab</h1>
        <p className="lede">How the recommender was built and tested, in plain terms. Everything below is read from the files written by <code>python -m recsys.experiment</code> on {new Date(lab.generated_at_utc).toLocaleDateString()}, with {t.users_evaluated} test users. Nothing here is typed in by hand.</p>
        <div className="stubs">
          <Stub label="Popularity only" value={pct(sys.popularity.recall)} sub="the baseline to beat" />
          <Stub label="ALS (tuned)" value={pct(sys.als.recall)} sub={`${pct(sys.als.recall_ci95![0])} to ${pct(sys.als.recall_ci95![1])}`} />
          <Stub label="Hybrid (final)" value={pct(sys.hybrid.recall)} sub={`${pct(sys.hybrid.recall_ci95![0])} to ${pct(sys.hybrid.recall_ci95![1])}`} tone="final" />
        </div>
        <p className="fine muted">{`Recall@10 on the held-out test split, with 95% bootstrap intervals over users.${hybridCiOverlapsAls ? " The ALS and hybrid ranges overlap heavily, which is the honest headline: see “Is the hybrid actually better?”." : ""}`}</p>
      </header>

      <Section id="pipe" title="The pipeline" intro="Click through the five stages. The table underneath says exactly what changes when you rate a movie, and what doesn’t."><Pipeline lab={lab} /></Section>

      <Section id="compare" title="Model comparison" intro={`Every system sees the same ${t.users_evaluated} users, the same candidates (all movies they haven’t rated) and the same definition of relevant (a held-out rating of ${lab.protocol.like_threshold}+ stars).`}>
        <div className="toolbar">
          <div className="seg" role="radiogroup" aria-label="Metric">{METRICS.map((m) => <label key={m.key} className={metric === m.key ? "on" : ""}><input type="radio" name="metric" checked={metric === m.key} onChange={() => setMetric(m.key)} />{m.label}</label>)}</div>
          <div className="seg" role="radiogroup" aria-label="Split protocol">
            <label className={protocol === "user" ? "on" : ""}><input type="radio" name="proto" checked={protocol === "user"} onChange={() => setProtocol("user")} />Per-user time split (main)</label>
            <label className={protocol === "global" ? "on" : ""}><input type="radio" name="proto" checked={protocol === "global"} onChange={() => setProtocol("global")} />One global cutoff</label>
          </div>
        </div>
        <h3>{mLabel}, {protocol === "user" ? "main protocol" : `global cutoff ${lab.global_time_split.test_cutoff_date_utc} (${lab.global_time_split.users_evaluated} users, no re-tuning)`}</h3>
        <Bars rows={protocol === "user" ? rows : growsAll} max={max} ci={metric === "recall"} />
        {protocol === "global" && <p className="callout">Under this stricter time split (one calendar cutoff for everyone, no re-tuning) the top system by {mLabel} is {SYSTEM_LABEL[globalBest[0]]} at {pct(globalBest[1][metric])}, and every score is lower than under the per-user split. {pct(lab.global_time_split.share_of_test_likes_on_movies_with_zero_training_likes, 0)} of the test likes are movies no training user liked, so no collaborative model could ever recommend them. A single accuracy number should never be quoted without its split.</p>}
        <p className="fine muted">Definitions: {lab.protocol.metrics["recall@10"]}</p>
      </Section>

      <Section id="signif" title="Is the hybrid actually better?" intro="Paired bootstrap over users: the same users are resampled for both systems, so the interval is on the difference.">
        <Table head={["Comparison", "Difference", "95% interval", "Reading"]} rows={[
          ["Hybrid vs ALS", pts(dHA.mean_diff), `${pts(dHA.ci95[0])} to ${pts(dHA.ci95[1])}`, `Hybrid is ${word(dHA)} ALS`],
          ["Hybrid vs item-kNN", pts(dHK.mean_diff), `${pts(dHK.ci95[0])} to ${pts(dHK.ci95[1])}`, `Hybrid is ${word(dHK)} item-kNN`],
          ["ALS vs popularity", pts(dAP.mean_diff), `${pts(dAP.ci95[0])} to ${pts(dAP.ci95[1])}`, `ALS is ${word(dAP)} popularity`],
          ["Tuned ALS vs v1 settings", pts(dTV.mean_diff), `${pts(dTV.ci95[0])} to ${pts(dTV.ci95[1])}`, `Tuned ALS is ${word(dTV)} the v1 settings`],
        ]} />
        <p>Across five random seeds, ALS scored {pct(Math.min(...seeds.map((s) => s.als)))} to {pct(Math.max(...seeds.map((s) => s.als)))} and the hybrid {pct(Math.min(...seeds.map((s) => s.hybrid)))} to {pct(Math.max(...seeds.map((s) => s.hybrid)))} (standard deviations {pct(sd(seeds.map((s) => s.als)), 2)} and {pct(sd(seeds.map((s) => s.hybrid)), 2)}). The hybrid was ahead of ALS in {seeds.filter((x) => x.hybrid > x.als).length} of {seeds.length} seeds{bucketsAll ? ", in every history-size group" : ""}{coldAll ? " and at every new-user size" : ""}. A gap this small can still be luck, as the interval above shows. {bucketsAll && coldAll && seedsAll ? "It ships as the default because it was never behind ALS in any slice checked, and ALS-only stays one click away on the Discover page." : "It ships as the default because it won on the validation split; it was not ahead in every slice, so treat the choice as a judgement call. ALS-only stays one click away on the Discover page."}</p>
      </Section>

      <Section id="sparse" title="Sparse users and brand-new users" intro="Recall depends heavily on how much history a user has. Counts are the number of evaluated users in each group.">
        <h3>By history size (main test)</h3>
        <Table head={["History (ratings)", "Users", ...showSys.map((k) => SYSTEM_LABEL[k])]} rows={buckets.map(([b, v]) => [b, v.users, ...showSys.map((k) => pct(v.recall[k]))])} />
        <p className="fine muted">Heavy raters have lower recall because they have many more held-out likes to find with only 10 slots (recall is capped at 10 ÷ number of held-out likes), not because the model is worse for them.</p>
        <h3>New-user simulation</h3>
        <ColdChart lab={lab} metric={metric} />
        <p>With {kLo} known ratings the hybrid scores {pct(cs[kLo].systems.hybrid[metric])} against {pct(cs[kLo].systems.popularity[metric])} for popularity; with {kHi} it scores {pct(cs[kHi].systems.hybrid[metric])}. {gapHi > gapLo ? "The advantage over popularity grows as more ratings are known, which is why onboarding asks for several picks." : "The advantage over popularity did not grow with more ratings in this run."}</p>
      </Section>

      <Section id="beyond" title="Beyond accuracy: coverage, diversity, popularity bias" intro={`Accuracy isn’t the only thing a list can get wrong. ALS, item-kNN and the hybrid recommend movies at a mean popularity percentile of ${Math.min(...personalPop).toFixed(0)} to ${Math.max(...personalPop).toFixed(0)} (100 = the most-liked movie), so they lean heavily on popular titles; see how far the discovery control moves it below.`}>
        <Table head={["System", "Recall@10", "NDCG@10", "Catalog coverage", "Genre diversity (0 to 1)", "Mean popularity percentile"]} rows={showSys.map((k) => sysRow(k, sys[k]))} />
        <h3>What the “familiar to adventurous” control does (final hybrid, test users)</h3>
        <Table head={["Setting", "Popularity weight", "Recall@10", "Catalog coverage", "Genre diversity", "Mean popularity percentile"]}
          rows={Object.entries(lab.discovery_tradeoff).map(([k, s]) => [k.replaceAll("_", " "), s.popularity_weight, pct(s.recall), pct(s.coverage), s.diversity.toFixed(2), s.pop_pct.toFixed(1)])} />
        <p className="fine muted">Descriptive only: nothing was selected from this table. The default setting is the one validation chose. Catalog coverage is the share of all {lab.dataset.movies.toLocaleString()} movies that appear in anyone’s top 10; popularity percentile 100 means the most-liked movie.</p>
      </Section>

      <Section id="faiss" title="FAISS: exact, on purpose">
        <p>The index is exact (<code>IndexFlatIP</code>, brute-force inner product). With {lab.faiss.items.toLocaleString()} movies × {lab.faiss.dims} dimensions, one search takes about {lab.faiss.search_only_latency_ms.flat_top10.p50_ms.toFixed(2)} ms, so an approximate index buys nothing. As a check, an HNSW index returned the same top 10 as exact search for {pct(lab.faiss.hnsw_top10_overlap_with_exact, 1)} of {lab.faiss.queries} users: close, but not identical, and not faster at this size ({lab.faiss.search_only_latency_ms.hnsw_top10.p50_ms.toFixed(2)} ms). Approximate search starts to pay off in the millions of items. Exact search matched a NumPy ranking for {pct(lab.faiss.flat_top10_identical_to_numpy, 1)} of users; the remainder are float32 versus float64 near-ties.</p>
        <p className="fine muted">The v1 API asked FAISS for the whole {lab.faiss.items.toLocaleString()}-movie catalog on every request ({lab.faiss.search_only_latency_ms.flat_full_catalog_v1.p50_ms.toFixed(2)} ms vs {lab.faiss.search_only_latency_ms.flat_top10.p50_ms.toFixed(2)} ms now). Timings are the FAISS call only, single query. {lab.faiss.note}</p>
      </Section>

      <Section id="latency" title="Measured API latency">
        {lab.latency ? (
          <>
            <Table head={["Endpoint", "Requests", "Warm-up", "p50", "p95"]} rows={Object.entries(lab.latency.endpoints).map(([n, e]) => [n, e.requests, e.warmup_requests, `${e.p50_ms.toFixed(1)} ms`, `${e.p95_ms.toFixed(1)} ms`])} />
            <p className="fine muted">{lab.latency.setup.client}; {lab.latency.setup.server}. Machine: {lab.latency.setup.machine}. Measured {new Date(lab.latency.measured_at_utc).toLocaleString()}. {lab.latency.setup.note} Re-run <code>python benchmark.py</code> on your machine for your own numbers.</p>
          </>
        ) : <p className="muted">No benchmark yet. Start the API and run <code>python benchmark.py</code>.</p>}
      </Section>

      <Section id="method" title="Method and limits">
        <ul className="plain">
          <li><strong>Split.</strong> {lab.protocol.split}</li>
          <li><strong>Tuning.</strong> {lab.protocol.tuning}</li>
          <li><strong>Candidates.</strong> {lab.protocol.candidates}</li>
          <li><strong>Relevance.</strong> {lab.protocol.relevance}</li>
        </ul>
        <h3>Known limitations</h3>
        <ul className="plain">{lab.protocol.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
        <p className="fine muted">Environment: {Object.entries(lab.environment).map(([k, v]) => `${k} ${v}`).join(", ")}. Full run took {lab.runtime_seconds.toFixed(0)} s.</p>
      </Section>
    </div>
  );
}
