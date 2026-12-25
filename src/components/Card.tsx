import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface CardProps {
  title: string;
  /** Ein Satz, was hier zu sehen ist */
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Card({ title, description, action, className, children }: CardProps) {
  return (
    <section className={cn("card p-5", className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        {/* Der Text bricht zuerst um, die Aktion rutscht erst auf sehr schmalen Karten darunter. */}
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          {description && <p className="mt-0.5 max-w-prose text-xs text-subtle">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
