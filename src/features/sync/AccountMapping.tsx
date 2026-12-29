import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AccountType } from "@/db/types";
import { usePersons } from "@/hooks/usePersons";
import { isSupportedCurrency, suggestChoices, suggestName, type AccountChoice, type AccountOptions, type PendingConnection } from "@/lib/sync/connect";
import type { SyncAccount } from "@/lib/sync/types";

const CASH_TYPES: AccountType[] = ["giro", "tagesgeld", "kreditkarte"];

interface Props {
  pending: PendingConnection;
  connectionId: number | null;
  busy: boolean;
  onConfirm: (choices: Record<string, AccountChoice>, ownerIds: number[]) => void;
}

/** Ordnet die Konten der Bank den Konten in Thesarium zu. Vorausgewählt ist, was am ehesten passt. */
export function AccountMapping({ pending, connectionId, busy, onConfirm }: Props) {
  const { t } = useTranslation(["sync", "vermoegen", "schutz"]);
  const { data: persons } = usePersons();
  const [options, setOptions] = useState<AccountOptions | null>(null);
  const [ownerIds, setOwnerIds] = useState<number[]>([]);

  useEffect(() => {
    void suggestChoices(pending, connectionId).then(setOptions);
  }, [pending, connectionId]);

  useEffect(() => {
    if (persons?.length) setOwnerIds((current) => (current.length > 0 ? current : [persons[0].id]));
  }, [persons]);

  if (!options) return null;
  const { choices, available, moving } = options;
  const setChoice = (id: string, choice: AccountChoice) => setOptions({ ...options, choices: { ...choices, [id]: choice } });
  const selected = Object.values(choices).filter((c) => c.mode !== "skip");
  const createsNew = selected.some((c) => c.mode === "new");

  /** Vergebene Namen, ohne den dieses Kontos */
  const names = (account: SyncAccount) => [
    ...available.map((a) => a.name),
    ...Object.entries(choices).flatMap(([id, c]) => (id !== account.externalId && c.mode === "new" ? [c.name] : [])),
  ];

  /** Der vorgeschlagene Name zieht mit der Kontoart mit, ein selbst getippter bleibt. */
  function handleType(account: SyncAccount, choice: Extract<AccountChoice, { mode: "new" }>, accountType: AccountType) {
    const suggested = choice.name === suggestName(pending, account, names(account), choice.accountType);
    setChoice(account.externalId, { ...choice, accountType, name: suggested ? suggestName(pending, account, names(account), accountType) : choice.name });
  }

  function handleSelect(account: SyncAccount, value: string) {
    if (value === "skip") setChoice(account.externalId, { mode: "skip" });
    else if (value === "new") {
      setChoice(account.externalId, { mode: "new", name: suggestName(pending, account, names(account)), accountType: account.kind === "depot" ? "depot" : "giro" });
    } else setChoice(account.externalId, { mode: "existing", assetId: Number(value) });
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-subtle">{t("mapping.intro")}</p>
      <ul className="space-y-3">
        {pending.accounts.map((account) => {
          const choice = choices[account.externalId];
          const targets = available.filter((a) => (a.account_type === "depot") === (account.kind === "depot"));
          return (
            <li key={account.externalId} className="space-y-3 rounded-control border border-border p-3">
              <div>
                <p className="text-sm font-medium text-ink">{account.name}</p>
                {account.iban && <p className="font-mono text-xs text-subtle">{account.iban}</p>}
              </div>
              {isSupportedCurrency(account) ? <Select
                value={choice.mode === "existing" ? String(choice.assetId) : choice.mode}
                onValueChange={(value) => handleSelect(account, value)}
              >
                <SelectTrigger aria-label={t("mapping.targetLabel", { name: account.name })}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">{t("mapping.new")}</SelectItem>
                  {targets.map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {t("mapping.existing", { name: a.name })}
                    </SelectItem>
                  ))}
                  <SelectItem value="skip">{t("mapping.skip")}</SelectItem>
                </SelectContent>
              </Select> : <p className="text-xs text-subtle">{t("mapping.currency", { currency: account.currency })}</p>}
              {choice.mode === "new" && (
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    value={choice.name}
                    maxLength={60}
                    aria-label={t("mapping.nameLabel")}
                    onChange={(e) => setChoice(account.externalId, { ...choice, name: e.target.value })}
                  />
                  {account.kind === "cash" && (
                    <Select
                      value={choice.accountType}
                      onValueChange={(v) => handleType(account, choice, v as AccountType)}
                    >
                      <SelectTrigger aria-label={t("mapping.typeLabel")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CASH_TYPES.map((type) => (
                          <SelectItem key={type} value={type}>
                            {t(`vermoegen:accountType.${type as "giro"}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              )}
              {choice.mode === "existing" && moving.has(choice.assetId) && (
                <p className="text-xs text-subtle">{t("mapping.moves", { way: t(`schutz:connections.via.${moving.get(choice.assetId)!.provider}`) })}</p>
              )}
              {choice.mode === "existing" && account.kind === "depot" && (
                <p className="text-xs text-subtle">{t("mapping.depotHint")}</p>
              )}
            </li>
          );
        })}
      </ul>

      {createsNew && (persons?.length ?? 0) > 1 && (
        <fieldset className="space-y-1.5">
          <Label asChild>
            <legend>{t("mapping.owners")}</legend>
          </Label>
          <div className="flex flex-wrap gap-3">
            {persons?.map((p) => (
              <label key={p.id} className="flex items-center gap-1.5 text-sm">
                <Checkbox
                  checked={ownerIds.includes(p.id)}
                  onCheckedChange={(checked) =>
                    setOwnerIds((ids) => (checked ? [...ids, p.id] : ids.filter((id) => id !== p.id)))
                  }
                />
                {p.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <Button
        className="w-full"
        disabled={busy || selected.length === 0 || (createsNew && ownerIds.length === 0)}
        onClick={() => onConfirm(choices, ownerIds)}
      >
        {busy && <Loader2 className="animate-spin" />}
        {busy ? t("mapping.loading") : t("mapping.confirm")}
      </Button>
      {busy && <p className="text-center text-xs text-subtle">{t("mapping.loadingHint")}</p>}
    </div>
  );
}
