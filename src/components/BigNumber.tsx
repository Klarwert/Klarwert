import { cn } from "@/lib/utils";

/** Trennt „36.593,35 €“ in das, was zählt, und den Rest. */
const PARTS = /^(.*\d)([.,]\d{2}(?:\s?\D+)?)$/;
/** Nur bei Geld: In „1,16“ oder „7,72 %“ gehören die Stellen hinter dem Komma dazu. */
const CURRENCY = /[^\d\s.,+%\u2212-]/;

/** Die wichtigste Zahl einer Karte. Cent und Währung treten zurück, damit man die Summe auf einen Blick liest. */
export function BigNumber({ children, size = "md", className }: { children: string; size?: "md" | "lg"; className?: string }) {
  const [, main, rest] = (CURRENCY.test(children) ? PARTS.exec(children) : null) ?? [null, children, ""];
  return (
    <span className={cn("whitespace-nowrap proportional-nums font-bold tracking-[-0.045em]", size === "lg" ? "text-[clamp(40px,5vw,64px)] leading-none" : "text-[28px] leading-tight", className)}>
      {main}
      {rest && <span className="opacity-45">{rest}</span>}
    </span>
  );
}
