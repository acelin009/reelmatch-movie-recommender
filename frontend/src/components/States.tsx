import type { ReactNode } from "react";

export function Empty({ title, children, action, tone = "neutral" }: { title: string; children?: ReactNode; action?: ReactNode; tone?: "neutral" | "error" }) {
  return (
    <div className={`empty ${tone}`} role={tone === "error" ? "alert" : undefined}>
      <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden><rect x="6" y="10" width="36" height="28" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M6 18h36M14 10l-4 8M24 10l-4 8M34 10l-4 8" stroke="currentColor" strokeWidth="2" fill="none" /></svg>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof Error ? error.message : "Something went wrong.";
  return <Empty title="That didn't load" tone="error" action={retry && <button className="btn" onClick={retry}>Try again</button>}>{msg}</Empty>;
}

export function SkeletonRow({ count = 6 }: { count?: number }) {
  return (
    <div className="skeleton-row" aria-hidden>
      {Array.from({ length: count }, (_, i) => <div key={i} className="skeleton-card"><div className="sk sk-poster" /><div className="sk sk-line" /><div className="sk sk-line short" /></div>)}
    </div>
  );
}
