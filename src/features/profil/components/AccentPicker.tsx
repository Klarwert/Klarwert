import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pipette } from "lucide-react";
import { ACCENTS, isOwnAccent, type Accent, type Palette } from "@/lib/look";
import { cn } from "@/lib/utils";

const DOT = "size-7 rounded-full ring-offset-2 ring-offset-surface transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50";

/** Jedes Feld zeigt seine Farbe selbst: data-accent setzt sie in index.css, „passend“ nimmt die der Farbwelt. */
export function AccentPicker({ value, palette, onChange }: { value: Accent; palette: Palette; onChange: (accent: Accent) => void }) {
  const { t } = useTranslation("profil");
  const own = isOwnAccent(value);
  const [ownColor, setOwnColor] = useState<string>(own ? value : "#7c90ff");
  return (
    <div role="radiogroup" aria-label={t("settingsKeys.accent_color")} className="flex flex-wrap justify-end gap-2.5">
      {ACCENTS.map((accent) => (
        <button
          key={accent}
          type="button"
          role="radio"
          aria-checked={value === accent}
          aria-label={t(`settingsValues.accent.${accent}`)}
          title={t(`settingsValues.accent.${accent}`)}
          data-accent={accent === "match" ? undefined : accent}
          data-palette={accent === "match" ? palette : undefined}
          onClick={() => onChange(accent)}
          className={cn(DOT, "bg-brand", value === accent && "ring-2 ring-ink")}
        />
      ))}
      <label
        title={t("settingsValues.accent.own")}
        className={cn(DOT, "relative flex cursor-pointer items-center justify-center bg-fill text-subtle focus-within:ring-2 focus-within:ring-ink/50", own && "ring-2 ring-ink")}
        style={own ? { background: value } : undefined}
      >
        {!own && <Pipette className="size-3.5" aria-hidden="true" />}
        <input
          type="color"
          aria-label={t("settingsValues.accent.own")}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          value={ownColor}
          onChange={(e) => {
            setOwnColor(e.target.value);
            onChange(e.target.value as Accent);
          }}
        />
      </label>
    </div>
  );
}
