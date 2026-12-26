import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePersons } from "@/hooks/usePersons";
import { useSparzwecke } from "@/hooks/useSparzwecke";
import { useRescan } from "@/hooks/useRescan";
import { cleanIban, isValidIban } from "@/lib/ownIban";
import { reapplySettlement } from "@/lib/pipeline";
import { runInTransaction } from "@/db/client";
import { Switch } from "@/components/ui/switch";
import { updateAsset, type AssetWithOwners } from "@/db/repositories/assets";
import type { AccountType, ValuableType } from "@/db/types";
import { toast } from "sonner";
import { showErrorToast } from "@/lib/errorToast";
import { useTranslation } from "react-i18next";

const ACCOUNT_TYPES: AccountType[] = ["giro", "tagesgeld", "kreditkarte", "depot", "darlehen"];
const VALUABLE_TYPES: ValuableType[] = ["bausparvertrag", "bargeld", "sonstiges"];

interface EditAssetModalProps {
  asset: AssetWithOwners | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

export function EditAssetModal({ asset, onOpenChange, onSaved }: EditAssetModalProps) {
  const { t } = useTranslation(["vermoegen", "app"]);
  const [name, setName] = useState("");
  const [iban, setIban] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("giro");
  const [valuableType, setValuableType] = useState<ValuableType>("sonstiges");
  const [ownerIds, setOwnerIds] = useState<number[]>([]);
  const [sparzweckId, setSparzweckId] = useState<number | null>(null);
  const [settlement, setSettlement] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { rescan } = useRescan();

  const { data: persons } = usePersons();
  const { data: sparzwecke } = useSparzwecke();

  useEffect(() => {
    if (asset) {
      setName(asset.name);
      setIban(asset.iban ?? "");
      if (asset.account_type) setAccountType(asset.account_type);
      if (asset.valuable_type) setValuableType(asset.valuable_type);
      setOwnerIds(asset.owner_ids);
      setSparzweckId(asset.default_sparzweck_id);
      setSettlement(asset.is_settlement === 1);
    }
  }, [asset]);

  if (!asset) return null;

  const showSparzweck =
    (asset.kind === "account" && (accountType === "tagesgeld" || accountType === "depot")) ||
    (asset.kind === "valuable" && valuableType === "bausparvertrag");

  async function handleSubmit() {
    if (!asset || !name.trim()) return;
    if (asset.kind === "account" && iban.trim() && cleanIban(iban) !== asset.iban && !isValidIban(cleanIban(iban))) return showErrorToast(t("edit.ibanWrong"));
    const isSettlement = accountType === "giro" && settlement;
    setSubmitting(true);
    try {
      await updateAsset(asset.id, {
        name: name.trim(),
        account_type: asset.kind === "account" ? accountType : undefined,
        default_sparzweck_id: showSparzweck ? sparzweckId : null,
        iban: asset.kind === "account" ? iban : undefined,
        owner_ids: ownerIds,
        ...(asset.kind === "account" && { is_settlement: isSettlement ? 1 : 0 }),
      });
      // Mit IBAN, Name und Kontoart lassen sich mehr Umbuchungen und Gespartes erkennen.
      if (asset.kind === "account") {
        if (isSettlement !== (asset.is_settlement === 1)) await runInTransaction((db) => reapplySettlement(asset.id, db));
        await rescan(t("edit.saved", { name: name.trim() }));
      } else toast.success(t("app:common.success"));
      onSaved();
      onOpenChange(false);
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={!!asset} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t("edit.title")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="edit-asset-name">{t("edit.name")}</Label>
            <Input
              id="edit-asset-name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          {asset.kind === "account" && (
            <div className="space-y-1.5">
              <Label htmlFor="edit-asset-iban">{t("create.ibanOptional")}</Label>
              <Input
                id="edit-asset-iban"
                value={iban}
                placeholder="DE12 3456 7890 1234 5678 90"
                onChange={(e) => setIban(e.target.value)}
              />
              <p className="text-xs text-subtle">
                {t("create.ibanDesc")}
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="edit-asset-type">{t("create.type")}</Label>
            {asset.kind === "account" ? (
              <Select value={accountType} onValueChange={(v) => setAccountType(v as AccountType)}>
                <SelectTrigger id="edit-asset-type">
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
                <SelectTrigger id="edit-asset-type">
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
            {asset.kind === "account" && (accountType === "tagesgeld" || accountType === "depot") && (
              <p className="text-xs text-subtle">
                {t("create.savingsAccountDesc")}
              </p>
            )}
          </div>

          {asset.kind === "account" && accountType === "giro" && (
            <label className="flex items-start gap-3">
              <Switch checked={settlement} onCheckedChange={setSettlement} />
              <span className="text-sm text-ink">
                {t("edit.settlement")}
                <span className="mt-0.5 block text-xs text-subtle">{t("edit.settlementHint")}</span>
              </span>
            </label>
          )}

          <div className="space-y-1.5">
            <Label>{t("edit.owner")}</Label>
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

          {showSparzweck && (
            <div className="space-y-1.5">
              <Label htmlFor="edit-asset-sparzweck">{t("edit.defaultSavingsGoal")}</Label>
              <Select
                value={sparzweckId ? String(sparzweckId) : "none"}
                onValueChange={(v) => setSparzweckId(v === "none" ? null : Number(v))}
              >
                <SelectTrigger id="edit-asset-sparzweck">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("edit.noSavingsGoal")}</SelectItem>
                  {sparzwecke?.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("app:common.cancel")}
          </Button>
          <Button onClick={() => void handleSubmit()} disabled={submitting || !name.trim()}>
            {t("app:common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
