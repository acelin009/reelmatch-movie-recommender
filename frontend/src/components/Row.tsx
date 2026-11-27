import { useRef, type ReactNode } from "react";

/** Horizontally scrollable shelf. The scroller is a focusable region so keyboard users can scroll it. */
export function Row({ id, title, subtitle, children, aside }: { id: string; title: string; subtitle?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const by = (dir: number) => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: reduce ? "auto" : "smooth" });
  };
  return (
    <section className="shelf" aria-labelledby={`${id}-h`}>
      <div className="shelf-head">
        <div>
          <h2 id={`${id}-h`}>{title}</h2>
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
        <div className="shelf-tools">
          {aside}
          <button className="icon-btn" onClick={() => by(-1)} aria-label={`Scroll ${title} left`}>‹</button>
          <button className="icon-btn" onClick={() => by(1)} aria-label={`Scroll ${title} right`}>›</button>
        </div>
      </div>
      <div className="shelf-scroll" ref={ref} role="list" tabIndex={0} aria-label={title}>{children}</div>
    </section>
  );
}
