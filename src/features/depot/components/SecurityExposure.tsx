import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadExposures } from "@/db/repositories/exposure";
import { useExposureLabel } from "@/features/depot/useExposureLabel";
import { formatDate } from "@/lib/dates";
import { formatPercent } from "@/lib/money";
import type { Exposure, ExposureKind } from "@/lib/portfolio/exposure";
import { indexDate, INDEXES } from "@/lib/portfolio/indexData";
import type { ReportPosition } from "@/lib/portfolio/report";
import { useSettingsStore } from "@/stores/settingsStore";
import { ExposureDialog } from "./ExposureDialog";

const SHOWN = 4;

/** Region und Branche eines Wertpapiers, woher die Angabe kommt, und der Weg zum Ändern. */
export function SecurityExposure({ position }: { position: ReportPosition }) {
  const { t } = useTranslation("depot");
  const labelOf = useExposureLabel();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [editing, setEditing] = useState(false);
  const { data } = useQuery({ queryKey: ["portfolio-exposure", [position.isin]], queryFn: () => loadExposures([position]) });
  const exposure = data?.get(position.isin);
  if (!exposure) return null;

  const describe = (kind: ExposureKind) => {
    const known = Object.entries(exposure[kind].weights).sort((a, b) => b[1] - a[1]);
    if (known.length === 0) return t(exposure[kind].source === "not_equity" ? "exposure.not_equity" : "exposure.unknown");
    if (known.length === 1 && known[0][1] > 0.9995) return labelOf(kind, known[0][0]);
    const shown = known.slice(0, SHOWN).map(([key, weight]) => `${labelOf(kind, key)} ${formatPercent(weight, { digits: 0 })}`);
    return known.length > SHOWN ? `${shown.join(", ")} …` : shown.join(", ");
  };
  const origin = ({ source, index }: Exposure) => {
    if (source === "manual") return t("exposure.origin.manual");
    const date = index && indexDate(index);
    return date ? t("exposure.origin.index", { index: INDEXES[index], date: formatDate(date, dateFormat) }) : null;
  };
  const origins = [...new Set([origin(exposure.country), origin(exposure.sector)].filter((o) => o !== null))];

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-ink">{t("exposure.title")}</h3>
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          <Pencil />
          {t("exposure.change")}
        </Button>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm">
        {(["country", "sector"] as const).map((kind) => (
          <div key={kind} className="contents">
            <dt className="text-subtle">{t(`allocation.views.${kind}`)}</dt>
            <dd className="text-ink">{describe(kind)}</dd>
          </div>
        ))}
      </dl>
      {origins.length > 0 && <p className="text-xs text-subtle">{origins.join(" ")}</p>}
      {editing && <ExposureDialog position={position} exposure={exposure} onClose={() => setEditing(false)} />}
    </section>
  );
}
