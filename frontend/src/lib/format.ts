/** "Matrix, The (1999)" -> "The Matrix"; drops a trailing year and "(a.k.a. ...)" aliases. */
export function displayTitle(raw: string): string {
  let t = raw.replace(/\s*\(\d{4}\)\s*$/, "");
  t = t.replace(/\s*\((?:a\.k\.a\.|aka)[^)]*\)\s*$/i, "");
  const m = t.match(/^(.*), (The|A|An|Les|La|Le|Il|Das|Der|Die|El)(\s*\(.*\))?$/);
  if (m) t = `${m[2]} ${m[1]}${m[3] ?? ""}`;
  return t.trim();
}

export const compact = (n: number): string =>
  n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n);

export const pct = (x: number, digits = 1): string => `${(x * 100).toFixed(digits)}%`;

/** A rating of 4 stars or more counts as a "like" (same rule as the model). */
export const LIKE_THRESHOLD = 4;
export const isLike = (stars: number): boolean => stars >= LIKE_THRESHOLD;
