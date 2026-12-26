import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AmountInput } from "@/components/AmountInput";
import { CategorySelect } from "@/components/CategorySelect";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { createManualContract, generateRuleForContract } from "@/db/repositories/contracts";
import type { ContractInterval } from "@/db/types";
import { contractTemplate } from "@/lib/contractTemplate";
import { showErrorToast } from "@/lib/errorToast";
import { formatAmountInputOnBlur, parseAmountOrNaN, useCurrencySymbol } from "@/lib/money";

interface CreateContractFromTransactionsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Eine Buchung dient als Vorlage und bringt die übrigen ihres Absenders mit. Mehrere bleiben, wie sie gewählt sind. */
  selectedIds: number[];
  onCompleted: () => void;
}

const INTERVALS = ["monthly", "quarterly", "yearly", "irregular"] as const;

export function CreateContractFromTransactionsModal({ open, onOpenChange, selectedIds, onCompleted }: CreateContractFromTransactionsModalProps) {
  const { t } = useTranslation(["vertraege", "app"]);
  const queryClient = useQueryClient();
  const currency = useCurrencySymbol();
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [interval, setInterval] = useState<ContractInterval>("monthly");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [varies, setVaries] = useState(false);
  const [withOthers, setWithOthers] = useState(true);
  const [saving, setSaving] = useState(false);

  const { data: template } = useQuery({ queryKey: ["contract-template", selectedIds], queryFn: () => contractTemplate(selectedIds), enabled: open && selectedIds.length > 0, gcTime: 0 });
  useEffect(() => {
    if (!open || !template) return;
    setName(template.name);
    setAmount(formatAmountInputOnBlur((template.amountCents / 100).toFixed(2)));
    setInterval(template.interval);
    setCategoryId(template.categoryId);
    setVaries(template.varies);
    setWithOthers(true);
  }, [open, template]);

  const others = (template?.transactionIds.length ?? 0) - selectedIds.length;
  const cents = parseAmountOrNaN(amount);

  async function handleSave() {
    if (!template) return;
    setSaving(true);
    try {
      const contractId = await createManualContract(name.trim(), interval, categoryId, withOthers ? template.transactionIds : selectedIds, cents, varies);
      await generateRuleForContract(contractId);
      toast.success(t("fromTransactions.createdSuccess"));
      for (const key of ["contracts", "recurring-payments", "transactions"]) void queryClient.invalidateQueries({ queryKey: [key] });
      onCompleted();
      onOpenChange(false);
    } catch (e) {
      showErrorToast(`${t("app:errors.unknownError")}: ${String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{t(selectedIds.length === 1 ? "add" : "fromTransactions.title")}</DialogTitle>
          <DialogDescription>{t("fromTransactions.description", { count: selectedIds.length })}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="contract-name">{t("fromTransactions.contractName")}</Label>
            <Input id="contract-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="contract-amount">{t(varies ? "drawer.usualAmount" : "drawer.amount", { currency })}</Label>
              <AmountInput id="contract-amount" value={amount} onChange={setAmount} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="contract-interval">{t("drawer.interval")}</Label>
              <Select value={interval} onValueChange={(v) => setInterval(v as ContractInterval)}>
                <SelectTrigger id="contract-interval">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INTERVALS.map((key) => (
                    <SelectItem key={key} value={key}>
                      {t(`interval.${key}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="contract-varies">{t("drawer.varies")}</Label>
              <InfoTooltip text={t("drawer.variesInfo")} />
            </div>
            <Switch id="contract-varies" checked={varies} onCheckedChange={setVaries} />
          </div>

          <div className="space-y-1.5">
            <Label>{t("fromTransactions.categoryOptional")}</Label>
            <CategorySelect value={categoryId} onChange={setCategoryId} amountCents={template?.amountCents} allowNone />
            <p className="text-xs text-subtle">{t("fromTransactions.categoryApplied")}</p>
          </div>

          {others > 0 && (
            <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-ink">
              <Checkbox checked={withOthers} onCheckedChange={(checked) => setWithOthers(checked === true)} />
              {t("fromTransactions.others", { count: others })}
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("app:common.cancel")}
          </Button>
          <Button onClick={() => void handleSave()} disabled={saving || !template || !name.trim() || Number.isNaN(cents) || cents === 0}>
            {saving ? t("app:common.saving") : t("fromTransactions.createBtn")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
