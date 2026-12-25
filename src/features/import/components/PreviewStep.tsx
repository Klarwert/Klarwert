import { AmountInput } from "@/components/AmountInput";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/dates";
import { formatEurSigned } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";
import { NEW_ACCOUNT_TYPES, type ImportWizardState, type NewAccount } from "../useImportWizard";

const ROWS = 6;

export function PreviewStep({ wizard }: { wizard: ImportWizardState }) {
  const { t, preview, format, targetId, created, setCreated, isMultiAccount } = wizard;
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  if (!preview || !format) return null;

  const { parsed, skipped } = preview;
  const dates = parsed.map((r) => r.booking_date).sort();

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm text-ink">
            {parsed.length > 0
              ? t("import.preview.found", { count: parsed.length, from: formatDate(dates[0], dateFormat), to: formatDate(dates[dates.length - 1], dateFormat) })
              : t("import.preview.nothing")}
            {skipped > 0 && <span className="text-subtle"> {t("import.preview.unusable", { count: skipped })}</span>}
          </p>
          <button type="button" className="text-sm text-brand hover:underline" onClick={() => wizard.setStep("columns")}>
            {t("import.preview.columns")}
          </button>
        </div>
        <table className="w-full text-sm">
          <tbody>
            {parsed.slice(0, ROWS).map((row, i) => (
              <tr key={i} className="border-t border-border">
                <td className="num w-24 py-2 pr-3 text-subtle">{formatDate(row.booking_date, dateFormat)}</td>
                <td className="max-w-0 truncate py-2 pr-3">
                  <span className="text-ink">{row.counterparty}</span>
                  {row.purpose && <span className="ml-2 text-subtle">{row.purpose}</span>}
                </td>
                <td className={cn("num w-32 py-2 text-right", row.amount_cents > 0 ? "text-positive" : "text-ink")}>{formatEurSigned(row.amount_cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {parsed.length > ROWS && <p className="border-t border-border pt-2 text-xs text-subtle">{t("import.preview.more", { count: parsed.length - ROWS })}</p>}
      </div>

      {!isMultiAccount && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="import-target">{t("import.account.target")}</Label>
            <Select value={String(targetId)} onValueChange={(value) => wizard.setTargetId(value === "new" ? "new" : Number(value))}>
              <SelectTrigger id="import-target">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="new">{t("import.account.new")}</SelectItem>
                {wizard.accounts.map((a) => (
                  <SelectItem key={a.id} value={String(a.id)}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="import-balance">{t(wizard.isFirstImport ? "import.balance.label" : "import.balance.labelOptional")}</Label>
            <AmountInput id="import-balance" placeholder="0,00" value={wizard.balance} disabled={wizard.balanceUnknown} onChange={wizard.setBalance} />
            <p className="text-xs text-subtle">
              {format.balanceHint ? t("import.balance.fromFile", { date: formatDate(format.balanceHint.date, dateFormat) }) : t("import.balance.hint")}{" "}
              {wizard.isFirstImport && (
                <button type="button" className="text-brand hover:underline" onClick={() => wizard.setBalanceUnknown((v) => !v)}>
                  {t(wizard.balanceUnknown ? "import.balance.enter" : "import.balance.unknown")}
                </button>
              )}
            </p>
          </div>
          {targetId === "new" && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="import-name">{t("import.account.name")}</Label>
                <Input id="import-name" value={created.name} onChange={(e) => setCreated((prev) => ({ ...prev, name: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="import-type">{t("import.account.type")}</Label>
                <Select value={created.type} onValueChange={(value) => setCreated((prev) => ({ ...prev, type: value as NewAccount["type"] }))}>
                  <SelectTrigger id="import-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {NEW_ACCOUNT_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {t(`import.account.types.${type}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
        </div>
      )}
      {isMultiAccount && <p className="text-sm text-subtle">{t("import.balance.multiAccount")}</p>}

      {wizard.showsInvert && (
        <Toggle id="import-invert" label={t("import.invert.label")} hint={t("import.invert.hint")} checked={wizard.invertAmounts} onChange={wizard.setInvertAmounts} />
      )}
      {wizard.canReplace && (
        <Toggle
          id="import-replace"
          label={t("import.replace.label")}
          hint={t("import.replace.hint")}
          checked={wizard.mode === "replace_all"}
          onChange={(checked) => wizard.setMode(checked ? "replace_all" : "upsert")}
        />
      )}
    </div>
  );
}

function Toggle(props: { id: string; label: string; hint: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={props.id}>{props.label}</Label>
        <p className="mt-0.5 text-xs text-subtle">{props.hint}</p>
      </div>
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onChange} />
    </div>
  );
}
