/** Deterministic generative poster art. No images, no external services, nothing copyrighted. */

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Small seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Motif =
  | "orbits" | "blinds" | "sunrise" | "blobs" | "slashes" | "peaks" | "moon" | "teeth"
  | "hearts" | "curtain" | "grid" | "dunes" | "stripes";

interface Look { motif: Motif; hues: [number, number]; sat: number; light: number }

const LOOKS: Record<string, Look> = {
  "Sci-Fi": { motif: "orbits", hues: [178, 262], sat: 62, light: 42 },
  Thriller: { motif: "blinds", hues: [222, 330], sat: 52, light: 30 },
  Crime: { motif: "blinds", hues: [232, 8], sat: 48, light: 28 },
  Mystery: { motif: "blinds", hues: [255, 190], sat: 46, light: 28 },
  "Film-Noir": { motif: "blinds", hues: [220, 40], sat: 14, light: 24 },
  Action: { motif: "slashes", hues: [8, 38], sat: 78, light: 44 },
  Adventure: { motif: "peaks", hues: [28, 172], sat: 64, light: 42 },
  Animation: { motif: "blobs", hues: [312, 48], sat: 80, light: 54 },
  Children: { motif: "blobs", hues: [198, 52], sat: 78, light: 54 },
  Comedy: { motif: "blobs", hues: [46, 336], sat: 84, light: 56 },
  Drama: { motif: "sunrise", hues: [18, 268], sat: 42, light: 36 },
  Fantasy: { motif: "moon", hues: [276, 44], sat: 58, light: 36 },
  Horror: { motif: "teeth", hues: [350, 0], sat: 70, light: 22 },
  Romance: { motif: "hearts", hues: [340, 14], sat: 64, light: 48 },
  Musical: { motif: "curtain", hues: [352, 42], sat: 66, light: 38 },
  Documentary: { motif: "grid", hues: [200, 150], sat: 22, light: 34 },
  War: { motif: "stripes", hues: [84, 36], sat: 28, light: 30 },
  Western: { motif: "dunes", hues: [28, 8], sat: 62, light: 42 },
  IMAX: { motif: "orbits", hues: [210, 280], sat: 50, light: 36 },
};
const FALLBACK: Look = { motif: "grid", hues: [260, 200], sat: 30, light: 32 };

export interface PosterSpec {
  motif: Motif; bg1: string; bg2: string; accent: string; accent2: string; ink: string;
  seed: number; angle: number;
}

/** The first listed genre that we know how to draw decides the motif; the title decides everything else. */
export function posterSpec(title: string, genres: string[]): PosterSpec {
  const seed = hashString(title);
  const r = rng(seed);
  const key = genres.find((g) => g in LOOKS);
  const look = key ? LOOKS[key] : FALLBACK;
  const jitter = () => (r() - 0.5) * 36;
  const h1 = (look.hues[0] + jitter() + 360) % 360;
  const h2 = (look.hues[1] + jitter() + 360) % 360;
  return {
    motif: look.motif, seed, angle: Math.round(r() * 40 - 20),
    bg1: `hsl(${h1} ${look.sat}% ${Math.max(10, look.light - 18)}%)`,
    bg2: `hsl(${h2} ${look.sat}% ${look.light - 6}%)`,
    accent: `hsl(${(h1 + 28) % 360} ${Math.min(95, look.sat + 18)}% ${Math.min(74, look.light + 28)}%)`,
    accent2: `hsl(${(h2 + 330) % 360} ${Math.min(95, look.sat + 12)}% ${Math.min(70, look.light + 20)}%)`,
    ink: "#FBF4EA",
  };
}

/** Greedy word wrap into at most `maxLines` lines of roughly `width` characters; the last line gets an ellipsis. */
export function wrapTitle(text: string, width = 13, maxLines = 4): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (cur && (cur + " " + w).length > width) { lines.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S{0,2}$/, "") + "…";
    return kept;
  }
  return lines;
}
