import type { ReactNode } from "react";

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="space-y-5">{children}</ol>;
}

/** Ein Schritt einer Anleitung mit Nummer. */
export function Step({ number, title, children }: { number: number; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs text-on-brand">{number}</span>
      <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
        <p className="text-sm font-medium text-ink">{title}</p>
        {children}
      </div>
    </li>
  );
}

/** Beschriftung genau so, wie sie auf der fremden Seite steht. */
export function Quote({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-ink">{children}</strong>;
}
