import { describe, expect, it } from "vitest";
import { compact, displayTitle, isLike, pct } from "./format";
import { hashString, posterSpec, wrapTitle } from "./poster";
import { verdict } from "./lab";

describe("displayTitle", () => {
  it("moves trailing articles and drops the year", () => {
    expect(displayTitle("Matrix, The (1999)")).toBe("The Matrix");
    expect(displayTitle("Toy Story (1995)")).toBe("Toy Story");
  });
  it("drops a-k-a aliases but keeps other parentheses", () => {
    expect(displayTitle("Seven (a.k.a. Se7en) (1995)")).toBe("Seven");
    expect(displayTitle("City of Lost Children, The (Cité des enfants perdus, La) (1995)")).toBe("The City of Lost Children (Cité des enfants perdus, La)");
  });
});

describe("format helpers", () => {
  it("compacts counts and formats percentages", () => {
    expect(compact(999)).toBe("999"); expect(compact(1500)).toBe("1.5k"); expect(compact(12000)).toBe("12k");
    expect(pct(0.0931)).toBe("9.3%");
  });
  it("uses the same like threshold as the model (4 stars)", () => {
    expect(isLike(3.5)).toBe(false); expect(isLike(4)).toBe(true);
  });
});

describe("generated posters", () => {
  it("are deterministic and depend on the title", () => {
    expect(posterSpec("Heat (1995)", ["Action"])).toEqual(posterSpec("Heat (1995)", ["Action"]));
    expect(posterSpec("Heat (1995)", ["Action"]).bg1).not.toBe(posterSpec("Ronin (1998)", ["Action"]).bg1);
    expect(hashString("a")).not.toBe(hashString("b"));
  });
  it("pick the motif from the first drawable genre and fall back for none", () => {
    expect(posterSpec("X", ["Sci-Fi", "Thriller"]).motif).toBe("orbits");
    expect(posterSpec("X", ["Made-up"]).motif).toBe("grid");
    expect(posterSpec("X", []).motif).toBe("grid");
  });
  it("wrap long titles into at most the allowed lines with an ellipsis", () => {
    const lines = wrapTitle("Dr. Strangelove or: How I Learned to Stop Worrying and Love the Bomb", 12, 4);
    expect(lines.length).toBeLessThanOrEqual(4); expect(lines[lines.length - 1].endsWith("…")).toBe(true);
    expect(wrapTitle("Heat")).toEqual(["Heat"]);
  });
});

describe("verdict", () => {
  it("only claims a difference when the interval excludes zero", () => {
    expect(verdict({ mean_diff: 0.002, ci95: [-0.003, 0.006] })).toBe("inconclusive");
    expect(verdict({ mean_diff: 0.04, ci95: [0.03, 0.05] })).toBe("better");
    expect(verdict({ mean_diff: -0.04, ci95: [-0.05, -0.03] })).toBe("worse");
  });
});
