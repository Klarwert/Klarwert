import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveExposure } from "@/db/repositories/exposure";
import { listSecurities } from "@/db/repositories/securities";
import { useExposureLabel } from "@/features/depot/useExposureLabel";
import { showErrorToast } from "@/lib/errorToast";
import { formatPercent } from "@/lib/money";
import { COUNTRIES } from "@/lib/portfolio/countries";
import type { Exposure, ExposureKind } from "@/lib/portfolio/exposure";
import { indexDate, INDEXES, type IndexKey } from "@/lib/portfolio/indexData";
import type { ReportPosition } from "@/lib/portfolio/report";
import { SECTORS } from "@/lib/portfolio/sectors";

interface Row {
  key: string;
  percent: string;
}
type Rows = Record<ExposureKind, Row[]>;

const KINDS: ExposureKind[] = ["country", "sector"];
const KNOWN_INDEXES = (Object.keys(INDEXES) as IndexKey[]).filter((key) => indexDate(key) !== null);

const toBp = (text: string) => {
  const value = Number.parseFloat(text.replace(",", "."));
  return Number.isFinite(value) ? Math.round(Math.max(0, value) * 100) : 0;
};
/** Kleinstanteile tippt niemand nach, sie blieben sonst als lange Liste stehen. */
const MIN_PREFILLED = 0.005;
const toRows = ({ weights }: Exposure): Row[] => {
  const rows = Object.entries(weights)
    .filter(([, weight]) => weight >= MIN_PREFILLED)
    .sort((a, b) => b[1] - a[1])
    .map(([key, weight]) => ({ key, percent: String(Math.round(weight * 1000) / 10).replace(".", ",") }));
  return rows.length > 0 ? rows : [{ key: "", percent: "100" }];
};

interface Props {
  position: ReportPosition;
  exposure: Record<ExposureKind, Exposure>;
  onClose: () => void;
}

/** Region und Branche selbst festlegen: wie ein bekannter Index oder mit eigenen Anteilen. */
export function ExposureDialog({ position, exposure, onClose }: Props) {
  const { t } = useTranslation("depot");
  const queryClient = useQueryClient();
  const { data: securities } = useQuery({ queryKey: ["securities"], queryFn: listSecurities });
  const saved = KINDS.some((kind) => exposure[kind].source === "manual") ? "manual" : (securities?.get(position.isin)?.index_key ?? "auto");
  const [picked, setPicked] = useState<string | null>(null);
  const mode = picked ?? saved;
  const [rows, setRows] = useState<Rows>({ country: toRows(exposure.country), sector: toRows(exposure.sector) });
  const [saving, setSaving] = useState(false);

  const filled = (kind: ExposureKind) => rows[kind].filter((row) => row.key && toBp(row.percent) > 0);
  const sum = (kind: ExposureKind) => filled(kind).reduce((total, row) => total + toBp(row.percent), 0);
  const isTooMuch = mode === "manual" && KINDS.some((kind) => sum(kind) > 10_000);

  async function save() {
    setSaving(true);
    try {
      const manual = mode === "manual" ? KINDS.flatMap((kind) => filled(kind).map((row) => ({ kind, key: row.key, weight_bp: toBp(row.percent) }))) : [];
      await saveExposure(position.isin, mode === "manual" || mode === "auto" ? null : (mode as IndexKey), manual);
      await queryClient.invalidateQueries();
      toast.success(t("exposure.saved"));
      onClose();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-[520px] overflow-y-auto">
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("exposure.title")}</DialogTitle>
            <DialogDescription>{position.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="exposure-mode">{t("exposure.mode")}</Label>
            <Select value={mode} onValueChange={setPicked}>
              <SelectTrigger id="exposure-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">{t("exposure.auto")}</SelectItem>
                <SelectItem value="manual">{t("exposure.manual")}</SelectItem>
                {KNOWN_INDEXES.map((key) => (
                  <SelectItem key={key} value={key}>
                    {t("exposure.like", { index: INDEXES[key] })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {mode === "manual" &&
            KINDS.map((kind) => <WeightRows key={kind} kind={kind} rows={rows[kind]} sumBp={sum(kind)} onChange={(next) => setRows((all) => ({ ...all, [kind]: next }))} />)}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("modal.cancel")}
            </Button>
            <Button type="submit" disabled={saving || isTooMuch}>
              {t("modal.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function WeightRows({ kind, rows, sumBp, onChange }: { kind: ExposureKind; rows: Row[]; sumBp: number; onChange: (rows: Row[]) => void }) {
  const { t } = useTranslation("depot");
  const labelOf = useExposureLabel();
  const options = useMemo(
    () => (kind === "country" ? COUNTRIES : [...SECTORS]).map((key) => ({ key, label: labelOf(kind, key) })).sort((a, b) => a.label.localeCompare(b.label)),
    [kind, labelOf],
  );
  const change = (index: number, part: Partial<Row>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...part } : row)));
  const taken = new Set(rows.map((row) => row.key));

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium text-ink">{t(`allocation.views.${kind}`)}</legend>
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <Select value={row.key} onValueChange={(key) => change(i, { key })}>
            <SelectTrigger className="min-w-0 flex-1" aria-label={t(`allocation.views.${kind}`)}>
              <SelectValue placeholder={t(`exposure.pick.${kind}`)} />
            </SelectTrigger>
            <SelectContent>
              {options
                .filter((option) => option.key === row.key || !taken.has(option.key))
                .map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <div className="relative w-24">
            <Input inputMode="decimal" className="num pr-7 text-right" aria-label={t("exposure.share")} value={row.percent} onChange={(e) => change(i, { percent: e.target.value })} />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-subtle">%</span>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label={t("exposure.remove")} onClick={() => onChange(rows.filter((_, k) => k !== i))}>
            <X className="size-4" />
          </Button>
        </div>
      ))}
      <div className="flex items-center justify-between gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...rows, { key: "", percent: String(Math.max(0, 10_000 - sumBp) / 100).replace(".", ",") }])}>
          <Plus />
          {t(`exposure.add.${kind}`)}
        </Button>
        <p className={sumBp > 10_000 ? "num text-xs text-negative" : "num text-xs text-subtle"}>
          {sumBp > 10_000 ? t("exposure.tooMuch", { sum: formatPercent(sumBp / 10_000) }) : sumBp < 10_000 && t("exposure.open", { rest: formatPercent(1 - sumBp / 10_000) })}
        </p>
      </div>
    </fieldset>
  );
}
