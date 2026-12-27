import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { BankFormatForm } from "@/features/feedback/BankFormatForm";
import { buildBankProfile } from "@/lib/contribute";
import type { FileFormat } from "@/lib/import/fileFormat";
import type { RunImportResult } from "@/lib/import/runImport";
import { formatEur } from "@/lib/money";
import type { ImportWizardState } from "../useImportWizard";

type Counts = Pick<RunImportResult, "rowsNew" | "rowsUpdated" | "rowsSkipped" | "rowsUnusable" | "rowsAutoCategorized" | "transfersFound">;

export function ResultStep({ wizard }: { wizard: ImportWizardState }) {
  const { t, result, format } = wizard;
  if (!result) return null;

  if (result.status === "failed") {
    return (
      <div role="alert" className="rounded-control bg-negative/10 p-3 text-sm text-ink">
        <p>{t("import.result.failed", { error: result.errorMessage })}</p>
        <p className="mt-1 text-subtle">{t("import.result.unchanged")}</p>
      </div>
    );
  }

  const parts = "perAccount" in result ? result.perAccount : [result];
  const sum = (key: keyof Counts) => parts.reduce((total, part) => total + part[key], 0);
  const lines = [
    [sum("rowsAutoCategorized"), t("import.result.categorized", { count: sum("rowsAutoCategorized") })],
    [sum("transfersFound"), t("import.result.transfers", { count: sum("transfersFound") })],
    [sum("rowsUpdated"), t("import.result.updated", { count: sum("rowsUpdated") })],
    [sum("rowsSkipped"), t("import.result.known", { count: sum("rowsSkipped") })],
    [sum("rowsUnusable"), t("import.result.unusable", { count: sum("rowsUnusable") })],
  ] as const;

  const warnings: string[] = [];
  if (parts.some((p) => p.balanceUnconfirmed)) warnings.push(t("import.result.balanceUnconfirmed"));
  if (!("perAccount" in result)) {
    if (result.balanceMismatchCents !== null) warnings.push(t("import.result.balanceMismatch", { amount: formatEur(result.balanceMismatchCents) }));
    if (result.lostMetadataCount > 0) warnings.push(t("import.result.lostMetadata", { count: result.lostMetadataCount }));
  } else if (result.rowsIgnoredUnmapped > 0) warnings.push(t("import.result.unmapped", { count: result.rowsIgnoredUnmapped }));

  return (
    <div className="space-y-4 py-2">
      <div className="flex items-center gap-3">
        <CircleCheck className="size-7 shrink-0 text-positive" />
        <p className="text-base font-semibold text-ink">{t("import.result.new", { count: sum("rowsNew") })}</p>
      </div>
      <ul className="space-y-1 text-sm text-subtle">
        {lines.filter(([count]) => count > 0).map(([, text]) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      {warnings.map((text) => (
        <p key={text} className="flex items-start gap-2 rounded-control bg-warning/15 px-3 py-2 text-sm text-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          {text}
        </p>
      ))}
      <AutoImportOffer />
      {format && !format.certain && buildBankProfile(format, "") && <ShareFormatOffer format={format} />}
    </div>
  );
}

/** Nur wenn die Spalten von Hand zugeordnet wurden, denn alles andere erkennt Thesarium schon bei jedem. */
function ShareFormatOffer({ format }: { format: FileFormat }) {
  const { t } = useTranslation("feedback");
  const [state, setState] = useState<"offer" | "form" | "done">("offer");
  if (state === "done") return null;
  return (
    <div className="space-y-4 rounded-control bg-fill px-4 py-3">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-ink">{t("bank.offer")}</p>
          <p className="text-xs text-subtle">{t("bank.offerHint")}</p>
        </div>
        {state === "offer" && (
          <Button size="sm" variant="outline" onClick={() => setState("form")}>
            {t("bank.offerButton")}
          </Button>
        )}
      </div>
      {state === "form" && <BankFormatForm format={format} onDone={() => setState("done")} />}
    </div>
  );
}

/** Nach dem ersten Import von Hand der passende Moment, ihn abzugeben. */
function AutoImportOffer() {
  const { t } = useTranslation("app");
  const { data: watch, refetch } = useQuery({ queryKey: ["setting", "import_watch"], queryFn: () => getSetting("import_watch") });
  const [switchedOn, setSwitchedOn] = useState(false);
  if (watch === undefined || (watch !== "off" && !switchedOn)) return null;
  return (
    <div className="flex items-center justify-between gap-4 rounded-control bg-fill px-4 py-3">
      <div>
        <p className="text-sm font-medium text-ink">{t("import.auto.offer")}</p>
        <p className="text-xs text-subtle">{t("import.auto.offerHint")}</p>
      </div>
      <Switch
        checked={switchedOn}
        aria-label={t("import.auto.offer")}
        onCheckedChange={(on) => {
          setSwitchedOn(on);
          void setSetting("import_watch", on ? "downloads" : "off").then(() => refetch());
        }}
      />
    </div>
  );
}
