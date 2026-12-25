import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ImportWizardState } from "../useImportWizard";

/** Eine Datei mit mehreren Konten (z. B. C24): Welches gehört wohin? */
export function AccountsStep({ wizard }: { wizard: ImportWizardState }) {
  const { t, labels, accounts, accountChoices, setAccountChoices, newNames, setNewNames } = wizard;
  return (
    <ul className="divide-y divide-border">
      {labels.map((label) => {
        const choice = accountChoices[label] ?? "new";
        return (
          <li key={label} className="grid grid-cols-2 items-start gap-4 py-3">
            <span className="pt-2 text-sm font-medium text-ink">{label}</span>
            <div className="space-y-2">
              <Select
                value={String(choice)}
                onValueChange={(value) => setAccountChoices((prev) => ({ ...prev, [label]: value === "new" || value === "skip" ? value : Number(value) }))}
              >
                <SelectTrigger aria-label={label}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">{t("import.account.new")}</SelectItem>
                  {accounts.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.name}
                    </SelectItem>
                  ))}
                  <SelectItem value="skip">{t("import.account.skip")}</SelectItem>
                </SelectContent>
              </Select>
              {choice === "new" && (
                <Input
                  aria-label={t("import.account.name")}
                  placeholder={t("import.account.name")}
                  value={newNames[label] ?? ""}
                  onChange={(e) => setNewNames((prev) => ({ ...prev, [label]: e.target.value }))}
                />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
