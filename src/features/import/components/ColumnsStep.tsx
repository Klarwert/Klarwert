import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EXTRA_FIELD_ROLES, type ColumnRole } from "@/lib/import/bankProfiles";
import { cn } from "@/lib/utils";
import type { FileRole } from "@/lib/import/fileFormat";
import type { ImportWizardState } from "../useImportWizard";

const MAIN_ROLES: ColumnRole[] = ["date", "amount", "counterparty", "purpose", "external_id"];
const MORE_ROLES: ColumnRole[] = ["counterparty_incoming", "counterparty_outgoing", ...EXTRA_FIELD_ROLES];

export function ColumnsStep({ wizard }: { wizard: ImportWizardState }) {
  const { t, format, setRole, canConfirmColumns } = wizard;
  if (!format) return null;
  return (
    <div className="space-y-3">
      <div className="overflow-auto rounded-control border border-border">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border">
              {format.file.headers.map((header, i) => {
                const role = format.roles[i] ?? "keep";
                return (
                  <th key={i} className="min-w-[170px] p-2 text-left font-medium">
                    <span className="mb-1 block truncate text-subtle">{header || "–"}</span>
                    <Select value={role} onValueChange={(value) => setRole(i, value as FileRole)}>
                      <SelectTrigger className={cn("h-8 text-xs", role !== "keep" && role !== "ignore" && "font-medium text-brand")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>{t("import.columns.main")}</SelectLabel>
                          {MAIN_ROLES.map((option) => (
                            <SelectItem key={option} value={option}>
                              {t(`import.roles.${option}`)}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                        <SelectGroup>
                          <SelectLabel>{t("import.columns.more")}</SelectLabel>
                          {MORE_ROLES.map((option) => (
                            <SelectItem key={option} value={option}>
                              {t(`import.roles.${option}`)}
                            </SelectItem>
                          ))}
                          <SelectItem value="keep">{t("import.columns.keep")}</SelectItem>
                          <SelectItem value="ignore">{t("import.columns.ignore")}</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {format.file.rows.slice(0, 8).map((row, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                {row.map((cell, j) => (
                  <td key={j} className="max-w-[260px] truncate p-2 text-subtle">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!canConfirmColumns && <p className="text-sm text-negative">{t("import.columns.incomplete")}</p>}
    </div>
  );
}
