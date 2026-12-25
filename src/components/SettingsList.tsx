import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { InfoTooltip } from "@/components/InfoTooltip";
import { cn } from "@/lib/utils";

/** Überschrift, darunter eine Karte mit Zeilen: links worum es geht, rechts das Bedienelement. */
export function SettingsGroup({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div className="px-1">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {description && <p className="mt-0.5 max-w-prose text-sm text-subtle">{description}</p>}
      </div>
      <div className="card divide-y divide-border/60 px-5">{children}</div>
    </section>
  );
}

interface SettingsRowProps {
  label: string;
  /** Verbindet die Beschriftung mit dem Bedienelement */
  htmlFor?: string;
  /** Steht klein darunter. Nur, was man vor dem Umschalten wissen muss. */
  hint?: ReactNode;
  /** Erklärung hinter dem kleinen „i“ */
  info?: string;
  icon?: ReactNode;
  children?: ReactNode;
}

export function SettingsRow({ label, htmlFor, hint, info, icon, children }: SettingsRowProps) {
  return (
    <div className="flex min-h-[56px] flex-wrap items-center gap-x-4 gap-y-2 py-3">
      {icon}
      <div className="min-w-0 flex-1 basis-56">
        <span className="flex items-center gap-1.5">
          <label htmlFor={htmlFor} className="text-sm text-ink">
            {label}
          </label>
          {info && <InfoTooltip text={info} />}
        </span>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-subtle">{hint}</p>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{children}</div>}
    </div>
  );
}

/** Für alles, was die meisten nie brauchen: da, aber zugeklappt. */
export function SettingsMore({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <details className={cn("group", className)}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-control px-1 py-1 text-sm text-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
        {title}
      </summary>
      <div className="mt-4 space-y-8">{children}</div>
    </details>
  );
}
