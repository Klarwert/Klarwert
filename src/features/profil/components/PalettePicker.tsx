import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { SettingsRow } from "@/components/SettingsList";
import { PALETTES, type Palette } from "@/lib/look";
import { cn } from "@/lib/utils";

/** Anteile der Farben im Muster, damit es wie eine Vermögensaufteilung wirkt */
const SAMPLE = [
  { slot: 1, share: 40 },
  { slot: 3, share: 28 },
  { slot: 4, share: 16 },
  { slot: 7, share: 10 },
  { slot: 5, share: 6 },
];

function Colors({ className }: { className?: string }) {
  return (
    <span className={cn("flex h-1.5 gap-0.5 overflow-hidden rounded-full", className)} aria-hidden="true">
      {SAMPLE.map(({ slot, share }) => (
        <span key={slot} style={{ flex: share, background: `rgb(var(--chart-${slot}))` }} />
      ))}
    </span>
  );
}

/** Zugeklappt nur die aktuelle Farbwelt. Jedes Muster zeigt sich in seinen eigenen Farben: data-palette setzt sie in index.css. */
export function PalettePicker({ value, onChange }: { value: Palette; onChange: (palette: Palette) => void }) {
  const { t } = useTranslation("profil");
  const [open, setOpen] = useState(false);
  return (
    <div>
      <SettingsRow label={t("settingsKeys.palette")}>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${t("settingsKeys.palette")}: ${t(`settingsValues.palette.${value}`)}`}
          onClick={() => setOpen(!open)}
          className="flex h-9 w-[230px] items-center gap-3 rounded-control bg-ink/[0.05] px-3 text-sm text-ink dark:bg-fill focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="truncate">{t(`settingsValues.palette.${value}`)}</span>
          <Colors className="ml-auto w-16" />
          <ChevronDown className={cn("size-4 shrink-0 text-subtle transition-transform", open && "rotate-180")} aria-hidden="true" />
        </button>
      </SettingsRow>
      {open && (
        <div role="radiogroup" aria-label={t("settingsKeys.palette")} className="grid grid-cols-2 gap-2.5 pb-5 pt-1 sm:grid-cols-4">
          {PALETTES.map((palette) => (
            <button
              key={palette}
              type="button"
              role="radio"
              aria-checked={value === palette}
              data-palette={palette}
              onClick={() => onChange(palette)}
              className={cn(
                "rounded-control border border-line bg-surface px-3 py-2.5 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                value === palette && "ring-2 ring-brand",
              )}
            >
              <span className="mb-2.5 flex items-center justify-between gap-2 text-[13px] font-medium text-ink">
                {t(`settingsValues.palette.${palette}`)}
                <span className="size-2.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
              </span>
              <Colors />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
