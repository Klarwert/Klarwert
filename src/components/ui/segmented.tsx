import { cn } from "@/lib/utils";

interface SegmentedProps<T extends string | number> {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  /** Ohne Rahmenfläche, z. B. für den Zeitraum an einem Diagramm */
  quiet?: boolean;
  className?: string;
}

/** Auswahl aus wenigen, sich ausschließenden Möglichkeiten. */
export function Segmented<T extends string | number>({ value, options, onChange, label, quiet = false, className }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex max-w-full overflow-x-auto rounded-pill [scrollbar-width:none]", quiet ? "gap-1" : "bg-fill p-0.5", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "shrink-0 whitespace-nowrap rounded-pill px-3.5 py-1 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            value !== option.value ? "text-subtle hover:text-ink" : quiet ? "bg-fill font-semibold text-ink" : "bg-surface font-medium text-ink shadow-sm dark:bg-subtle/40",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
