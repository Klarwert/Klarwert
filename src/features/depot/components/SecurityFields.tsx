import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface SecurityValue {
  isin: string;
  name: string;
}

interface Props {
  value: SecurityValue;
  onChange: (value: SecurityValue) => void;
  known: SecurityValue[];
  idPrefix: string;
}

/** ISIN und Name. Bekannte Wertpapiere stehen zur Auswahl und füllen beide Felder. */
export function SecurityFields({ value, onChange, known, idPrefix }: Props) {
  const { t } = useTranslation("depot");
  const listId = `${idPrefix}-securities`;

  function handleSearch(text: string) {
    const match = known.find((k) => k.isin === text.trim().toUpperCase() || k.name === text);
    onChange(match ?? { isin: text.toUpperCase(), name: known.some((k) => k.name === value.name) ? "" : value.name });
  }

  const isKnown = known.some((k) => k.isin === value.isin.trim());
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-isin`}>{t("transaction.security")}</Label>
        <Input id={`${idPrefix}-isin`} list={listId} value={value.isin} autoComplete="off" placeholder={t("transaction.securityPlaceholder")} onChange={(e) => handleSearch(e.target.value)} />
        <datalist id={listId}>
          {known.map((k) => (
            <option key={k.isin} value={k.isin}>
              {k.name}
            </option>
          ))}
        </datalist>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-name`}>{t("transaction.name")}</Label>
        <Input id={`${idPrefix}-name`} value={value.name} disabled={isKnown} onChange={(e) => onChange({ ...value, name: e.target.value })} />
      </div>
    </div>
  );
}

export const isSecurityComplete = (value: SecurityValue): boolean => value.isin.trim() !== "" && value.name.trim() !== "";
