import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";

const clamp = (v: number) => Math.min(5, Math.max(0.5, v));

function Star({ fill, uid }: { fill: number; uid: string }) {
  return (
    <svg viewBox="0 0 24 24" className="star" aria-hidden focusable="false">
      <defs><clipPath id={uid}><rect x="0" y="0" width={24 * fill} height="24" /></clipPath></defs>
      <path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.6l1.2-6.5L2.5 9.5l6.6-.9z" className="star-bg" />
      <path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.6l1.2-6.5L2.5 9.5l6.6-.9z" className="star-fg" clipPath={`url(#${uid})`} />
    </svg>
  );
}

/** One focusable slider (half-star steps). Mouse: click a half star; click the same value to clear.
 *  Keyboard: arrows ±0.5, 1-5 jump to whole stars, Home/End, Delete or Backspace clears. */
export function RatingInput({ value, onChange, label, size = "md" }: { value: number | null | undefined; onChange: (v: number | null) => void; label: string; size?: "sm" | "md" | "lg" }) {
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/:/g, "");
  const shown = hover ?? value ?? 0;
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return clamp(Math.ceil(((e.clientX - r.left) / r.width) * 10) / 2);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const cur = value ?? 0;
    let next: number | null | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = clamp(cur + 0.5);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = cur <= 0.5 ? null : cur - 0.5;
    else if (e.key === "Home") next = 0.5;
    else if (e.key === "End") next = 5;
    else if (e.key === "Delete" || e.key === "Backspace") next = null;
    else if (/^[1-5]$/.test(e.key)) next = Number(e.key);
    if (next !== undefined) { e.preventDefault(); onChange(next); }
  };
  return (
    <div className={`rating rating-${size}`} role="slider" tabIndex={0} aria-label={label}
      aria-valuemin={0.5} aria-valuemax={5} aria-valuenow={value ?? 0} aria-valuetext={value ? `${value} out of 5 stars` : "Not rated"}
      onKeyDown={onKey} onPointerMove={(e) => setHover(at(e))} onPointerLeave={() => setHover(null)}
      onClick={(e) => { const v = at(e as unknown as PointerEvent<HTMLDivElement>); onChange(v === value ? null : v); }}>
      {[0, 1, 2, 3, 4].map((i) => <Star key={i} uid={`${uid}${i}`} fill={Math.min(1, Math.max(0, shown - i))} />)}
    </div>
  );
}
