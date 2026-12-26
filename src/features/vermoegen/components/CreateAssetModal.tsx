import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/AmountInput";
import { DateInput } from "@/components/DateInput";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAssets } from "@/hooks/useAssets";
import { usePersons } from "@/hooks/usePersons";
import { useSparzwecke } from "@/hooks/useSparzwecke";
import { createAsset } from "@/db/repositories/assets";
import { addValueHistoryEntry } from "@/db/repositories/valueHistory";
import { suggestAccountName } from "@/lib/accountNames";
import { parseAmountToCents } from "@/lib/money";
import { todayIso } from "@/lib/dates";
import type { AccountType, AssetKind, ValuableType } from "@/db/types";
import type { AssetCreatePrefill } from "@/stores/uiStore";
import { toast } from "sonner";
import { useRescan } from "@/hooks/useRescan";
import { showErrorToast } from "@/lib/errorToast";

const ACCOUNT_TYPES: AccountType[] = ["giro", "tagesgeld", "kreditkarte", "depot", "darlehen"];
const VALUABLE_TYPES: ValuableType[] = ["bausparvertrag", "bargeld", "sonstiges"];

interface CreateAssetModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `accountType` ist null bei Sachwerten */
  onCreated: (assetId: number, accountType: AccountType | null) => void;
  /**
   * Vorbefüllung für den Auto-Konto-Vorschlag (wiederholt auffällige eigene IBAN + Namensabgleich,
   * siehe Bugfix-Runde 3, Punkt 4): IBAN kommt aus echten Bankdaten und ist deshalb ausgegraut/nicht
   * editierbar – der Nutzer bestätigt oder verwirft den Vorschlag, tippt die IBAN nicht selbst ab.
   */
  initial?: AssetCreatePrefill;
}

export function CreateAssetModal({ open, onOpenChange, onCreated, initial }: CreateAssetModalProps) {
  const { t } = useTranslation(["vermoegen", "app"]);
  const [kind, setKind] = useState<AssetKind>("account");
  const [accountType, setAccountType] = useState<AccountType>("giro");
  const [valuableType, setValuableType] = useState<ValuableType>("sonstiges");
  const [ownName, setName] = useState<string | null>(initial?.name ?? null);
  const { data: assets } = useAssets(true);
  const [iban, setIban] = useState(initial?.iban ?? "");
  const [ownerIds, setOwnerIds] = useState<number[]>([]);
  const [sparzweckId, setSparzweckId] = useState<number | null>(null);
  const [value, setValue] = useState("");
  const [valueDate, setValueDate] = useState(todayIso());
  const { rescan } = useRescan();
  const [submitting, setSubmitting] = useState(false);

  const { data: persons } = usePersons();
  const { data: sparzwecke } = useSparzwecke();

  // Ein Vorschlag wie „TR Depot“ oder „Giro“, der mit der Kontoart mitzieht, bis jemand selbst tippt.
  const name = ownName ?? (kind === "account" ? suggestAccountName(initial?.provider ?? "", accountType, assets?.map((a) => a.name)) : "");
  const requiresOwnerChoice = (persons?.length ?? 0) > 1;

  useEffect(() => {
    if (persons && persons.length === 1) {
      setOwnerIds([persons[0].id]);
    }
  }, [persons]);

  useEffect(() => {
    if (open && initial) {
      setKind(initial.kind ?? "account");
      if (initial.accountType) setAccountType(initial.accountType);
      setName(initial.name ?? null);
      setIban(initial.iban ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const showSparzweck =
    (kind === "account" && (accountType === "tagesgeld" || accountType === "depot")) ||
    (kind === "valuable" && valuableType === "bausparvertrag");

  function reset() {
    setKind("account");
    setAccountType("giro");
    setValuableType("sonstiges");
    setName(null);
    setIban("");
    setOwnerIds([]);
    setSparzweckId(null);
    setValue("");
    setValueDate(todayIso());
  }

  async function handleSubmit() {
    if (!name.trim()) return;
    if (kind === "valuable" && !value.trim()) return;
    setSubmitting(true);
    try {
      const assetId = await createAsset({
        name: name.trim(),
        kind,
        account_type: kind === "account" ? accountType : null,
        valuable_type: kind === "valuable" ? valuableType : null,
        default_sparzweck_id: showSparzweck ? sparzweckId : null,
        iban: kind === "account" ? iban : null,
        owner_ids: ownerIds,
      });

      if (kind === "valuable") {
        const cents = parseAmountToCents(value);
        await addValueHistoryEntry({
          asset_id: assetId,
          valued_at: valueDate,
          value_cents: cents,
          source: "manual",
        });
      }

      // Mit der Kontonummer zeigt sich, welche älteren Überweisungen auf dieses Konto gingen.
      if (kind === "account" && iban.trim()) await rescan(t("create.created", { name: name.trim() }));
      else toast.success(t("create.created", { name: name.trim() }));
      onCreated(assetId, kind === "account" ? accountType : null);
      reset();
      onOpenChange(false);
    } catch (e) {
      showErrorToast(`${t("app:errors.unknownError")}: ${String(e)}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{kind === "account" ? t("create.title") : t("create.titleValuable")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="asset-type">{t("create.type")}</Label>
            {kind === "account" ? (
              <Select value={accountType} onValueChange={(v) => setAccountType(v as AccountType)}>
                <SelectTrigger id="asset-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ACCOUNT_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`accountType.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Select value={valuableType} onValueChange={(v) => setValuableType(v as ValuableType)}>
                <SelectTrigger id="asset-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VALUABLE_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`valuableType.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {kind === "account" && (accountType === "tagesgeld" || accountType === "depot") && (
              <p className="text-xs text-subtle">
                {t("create.savingsAccountDesc")}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="asset-name">{t("create.name")}</Label>
            <Input
              id="asset-name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          {kind === "account" && (
            <div className="space-y-1.5">
              <Label htmlFor="asset-iban">{t("create.ibanOptional")}</Label>
              <Input
                id="asset-iban"
                value={iban}
                placeholder="DE12 3456 7890 1234 5678 90"
                onChange={(e) => setIban(e.target.value)}
                disabled={initial?.ibanLocked}
                className={initial?.ibanLocked ? "bg-accent text-subtle" : undefined}
              />
              <p className="text-xs text-subtle">
                {initial?.ibanLocked
                  ? t("create.ibanLocked")
                  : t("create.ibanDesc")}
              </p>
            </div>
          )}

          {requiresOwnerChoice && (
            <div className="space-y-1.5">
              <Label>{t("create.owner")}</Label>
              <div className="flex flex-wrap gap-3">
                {persons?.map((p) => (
                  <label key={p.id} className="flex items-center gap-1.5 text-sm">
                    <Checkbox
                      checked={ownerIds.includes(p.id)}
                      onCheckedChange={(checked) =>
                        setOwnerIds((prev) =>
                          checked ? [...prev, p.id] : prev.filter((id) => id !== p.id),
                        )
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </div>
          )}

          {showSparzweck && (
            <div className="space-y-1.5">
              <Label htmlFor="asset-sparzweck">{t("create.defaultSavingsGoal")}</Label>
              <Select
                value={sparzweckId ? String(sparzweckId) : "none"}
                onValueChange={(v) => setSparzweckId(v === "none" ? null : Number(v))}
              >
                <SelectTrigger id="asset-sparzweck">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("create.noSavingsGoal")}</SelectItem>
                  {sparzwecke?.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {kind === "valuable" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="asset-value">{t("create.value")}</Label>
                <AmountInput
                  id="asset-value"
                  placeholder="0,00"
                  value={value}
                  onChange={setValue}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !submitting && name.trim() && value.trim()) void handleSubmit();
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="asset-value-date">{t("create.initialDate")}</Label>
                <DateInput id="asset-value-date" max={todayIso()} value={valueDate} onChange={setValueDate} />
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("app:common.cancel")}
          </Button>
          <Button
            onClick={() => void handleSubmit()}
            disabled={submitting || !name.trim() || (requiresOwnerChoice && ownerIds.length === 0)}
          >
            {kind === "account" && accountType !== "depot" ? t("create.continueToImport") : t("create.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
