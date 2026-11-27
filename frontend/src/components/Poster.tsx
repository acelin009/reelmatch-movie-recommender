import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Movie } from "../api";
import { useMeta } from "../hooks";
import { displayTitle } from "../lib/format";
import { posterSpec, rng, wrapTitle, type PosterSpec } from "../lib/poster";

function Art({ spec }: { spec: PosterSpec }) {
  const r = rng(spec.seed ^ 0x9e3779b9);
  const { accent: a, accent2: b } = spec;
  const els: JSX.Element[] = [];
  const n = (min: number, max: number) => min + r() * (max - min);
  switch (spec.motif) {
    case "orbits":
      els.push(<circle key="p" cx={n(70, 130)} cy={n(90, 130)} r={n(22, 38)} fill={a} opacity=".92" />);
      for (let i = 0; i < 4; i++) els.push(<ellipse key={i} cx="100" cy="115" rx={50 + i * 22} ry={14 + i * 8} fill="none" stroke={i % 2 ? b : a} strokeWidth="1.5" opacity={0.7 - i * 0.12} transform={`rotate(${spec.angle - 10 + i * 6} 100 115)`} />);
      for (let i = 0; i < 26; i++) els.push(<circle key={`s${i}`} cx={n(4, 196)} cy={n(4, 200)} r={n(0.5, 1.6)} fill="#fff" opacity={n(0.3, 0.9)} />);
      break;
    case "blinds":
      for (let i = 0; i < 12; i++) els.push(<rect key={i} x="-10" y={8 + i * 16} width="220" height={n(3, 8)} fill={i % 3 ? a : b} opacity={n(0.25, 0.6)} transform={`skewY(${spec.angle / 5})`} />);
      els.push(<path key="d" d={`M100 ${n(70, 90)} l${n(24, 36)} ${n(40, 56)} l-${n(24, 36)} ${n(40, 56)} l-${n(24, 36)} -${n(40, 56)} z`} fill="#0b0814" opacity=".78" />);
      break;
    case "sunrise":
      els.push(<circle key="s" cx={n(70, 130)} cy="176" r={n(46, 64)} fill={a} />);
      els.push(<rect key="h" x="0" y="176" width="200" height="124" fill={spec.bg1} opacity=".9" />);
      for (let i = 0; i < 6; i++) els.push(<rect key={i} x={100 - 60 + i * 6} y={184 + i * 9} width={120 - i * 12} height="2.4" fill={a} opacity={0.5 - i * 0.07} />);
      break;
    case "blobs":
      for (let i = 0; i < 7; i++) els.push(<circle key={i} cx={n(10, 190)} cy={n(10, 210)} r={n(18, 54)} fill={i % 2 ? a : b} opacity={n(0.5, 0.88)} style={{ mixBlendMode: "screen" }} />);
      break;
    case "slashes":
      for (let i = 0; i < 6; i++) els.push(<polygon key={i} points={`${n(-20, 150)},0 ${n(40, 210)},0 ${n(0, 120)},230 ${n(-60, 70)},230`} fill={i % 2 ? a : b} opacity={n(0.28, 0.7)} />);
      els.push(<circle key="c" cx={n(60, 140)} cy={n(70, 110)} r={n(20, 30)} fill="#fff" opacity=".85" />);
      break;
    case "peaks":
      els.push(<circle key="s" cx={n(50, 150)} cy={n(60, 90)} r="26" fill={b} opacity=".95" />);
      [[0.9, 0], [0.7, 1], [0.5, 2]].forEach(([o, i]) => els.push(<polygon key={`m${i}`} points={`${n(-40, 20)},230 ${n(60, 140)},${n(90, 130) + i * 22} ${n(180, 260)},230`} fill={i % 2 ? a : spec.bg1} opacity={o} />));
      break;
    case "moon":
      els.push(<circle key="m" cx="100" cy="100" r="44" fill={a} />, <circle key="c" cx={118} cy={90} r="40" fill={spec.bg2} />);
      for (let i = 0; i < 30; i++) els.push(<circle key={`s${i}`} cx={n(4, 196)} cy={n(4, 215)} r={n(0.5, 1.8)} fill={b} opacity={n(0.4, 1)} />);
      break;
    case "teeth": {
      const tri = (y: number, dir: number) => Array.from({ length: 8 }, (_, i) => `${i * 28},${y} ${i * 28 + 14},${y + dir * n(24, 48)} ${i * 28 + 28},${y}`).join(" ");
      els.push(<polygon key="t" points={`0,0 ${tri(0, 1)} 200,0`} fill="#0a0408" opacity=".85" />, <polygon key="b" points={`0,230 ${tri(230, -1)} 200,230`} fill="#0a0408" opacity=".85" />);
      els.push(<circle key="e" cx="100" cy="116" r="32" fill={a} />, <circle key="p" cx="100" cy="116" r="12" fill="#0a0408" />);
      break;
    }
    case "hearts":
      els.push(<circle key="1" cx="82" cy="104" r={n(40, 56)} fill={a} opacity=".8" />, <circle key="2" cx="122" cy="116" r={n(40, 56)} fill={b} opacity=".8" style={{ mixBlendMode: "screen" }} />);
      break;
    case "curtain":
      for (let i = 0; i < 9; i++) els.push(<rect key={i} x={i * 24 - 4} y="0" width="22" height="230" fill={i % 2 ? a : spec.bg1} opacity={i % 2 ? 0.5 : 0.8} />);
      els.push(<circle key="l" cx="100" cy="140" r="52" fill="#fff" opacity=".16" />);
      break;
    case "grid":
      for (let i = 0; i < 9; i++) els.push(<line key={`v${i}`} x1={i * 25} y1="0" x2={i * 25} y2="230" stroke={a} strokeWidth=".8" opacity=".35" />, <line key={`h${i}`} x1="0" y1={i * 26} x2="200" y2={i * 26} stroke={a} strokeWidth=".8" opacity=".35" />);
      els.push(<rect key="x" x={Math.floor(n(1, 6)) * 25} y={Math.floor(n(1, 6)) * 26} width="50" height="52" fill={b} opacity=".85" />);
      break;
    case "dunes":
      els.push(<circle key="s" cx={n(60, 140)} cy={n(90, 120)} r="34" fill={a} />);
      for (let i = 0; i < 3; i++) els.push(<path key={i} d={`M-10 ${150 + i * 28} Q ${n(40, 90)} ${110 + i * 28} 120 ${150 + i * 28} T 220 ${140 + i * 28} V260 H-10 Z`} fill={i % 2 ? b : spec.bg1} opacity={0.9 - i * 0.12} />);
      break;
    case "stripes":
      for (let i = 0; i < 8; i++) els.push(<rect key={i} x={-60 + i * 36} y="-20" width="14" height="300" fill={i % 2 ? a : b} opacity=".4" transform="rotate(24 100 150)" />);
      els.push(<circle key="c" cx="100" cy="110" r="30" fill="none" stroke="#fff" strokeWidth="2" opacity=".7" />);
      break;
  }
  return <>{els}</>;
}

export function GeneratedPoster({ title, year, genres }: { title: string; year: number | null; genres: string[] }) {
  const id = useId().replace(/:/g, "");
  const spec = posterSpec(title, genres);
  const lines = wrapTitle(displayTitle(title), 12, 4);
  const size = lines.length > 3 ? 15 : lines.length > 2 ? 17 : 20;
  return (
    <svg className="poster-svg" viewBox="0 0 200 300" preserveAspectRatio="xMidYMid slice" aria-hidden focusable="false">
      <defs>
        <linearGradient id={`bg${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={spec.bg1} /><stop offset="1" stopColor={spec.bg2} /></linearGradient>
        <linearGradient id={`sh${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stopColor="#0c0814" stopOpacity="0" /><stop offset="1" stopColor="#0c0814" stopOpacity=".92" /></linearGradient>
      </defs>
      <rect width="200" height="300" fill={`url(#bg${id})`} />
      <g><Art spec={spec} /></g>
      <rect width="200" height="300" fill={`url(#sh${id})`} />
      <g fill={spec.ink} fontFamily="var(--font-display)" fontWeight="700" fontSize={size}>
        {lines.map((l, i) => <text key={i} x="14" y={300 - 30 - (lines.length - 1 - i) * (size + 3)}>{l}</text>)}
      </g>
      {year && <text x="14" y="288" fill={spec.ink} opacity=".7" fontSize="10" fontFamily="var(--font-body)">{year}</text>}
    </svg>
  );
}

/** Real poster only if the server has a TMDB key; otherwise (or on any failure) the generated art. */
export function Poster({ movie }: { movie: Pick<Movie, "id" | "title" | "year" | "genres"> }) {
  const meta = useMeta();
  const enabled = !!meta.data?.posters_enabled;
  const q = useQuery({ queryKey: ["poster", movie.id], queryFn: () => api.poster(movie.id), enabled, retry: false, staleTime: Infinity });
  const [broken, setBroken] = useState(false);
  return (
    <div className="poster" aria-hidden>
      {q.data?.url && !broken
        ? <img src={q.data.url} alt="" loading="lazy" onError={() => setBroken(true)} />
        : <GeneratedPoster title={movie.title} year={movie.year} genres={movie.genres} />}
    </div>
  );
}
