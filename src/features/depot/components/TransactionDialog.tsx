import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AmountInput } from "@/components/AmountInput";
import { DateInput } from "@/components/DateInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { createDepotTransactions, listDepotTransactions, updateDepotTransaction, type DepotTransactionInput } from "@/db/repositories/depotTransactions";
import type { DepotTransaction, DepotTransactionType } from "@/db/types";
import { todayIso } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatAmountInputOnBlur, formatShares, parseAmountToCents, parseAmountToCentsOrZero, parseTypedNumber } from "@/lib/money";
import { sharesOn, splitDelta, transferCost } from "@/lib/portfolio/bookings";
import { parseShares, SHARE_EPSILON } from "@/lib/portfolio/ledger";
import { refreshPrices } from "@/lib/quotes";
import { useSettingsStore } from "@/stores/settingsStore";
import { isSecurityComplete, SecurityFields, type SecurityValue } from "./SecurityFields";

/** `move` gibt es nur im Dialog: gespeichert werden Aus- und Einlieferung. */
type FormType = DepotTransactionType | "move";

const COMMON = ["buy", "sell", "dividend"] as const;
const MORE: FormType[] = ["transfer_in", "transfer_out", "move", "split", "fee", "tax", "interest"];
const NEEDS_SHARES = new Set<FormType>(["buy", "sell", "transfer_in", "transfer_out", "move"]);
const NEEDS_AMOUNT = new Set<FormType>(["buy", "sell", "dividend", "fee", "tax", "interest"]);
const WITHOUT_AMOUNT = new Set<FormType>(["transfer_out", "move", "split"]);
const SECURITY_OPTIONAL = new Set<FormType>(["fee", "tax", "interest"]);
const OUTGOING = new Set<FormType>(["buy", "transfer_in", "fee"]);

interface Props {
  depots: AssetWithOwners[];
  securities: SecurityValue[];
  /** Vorhandene Buchung bearbeiten */
  transaction?: DepotTransaction;
  onClose: () => void;
}

const toField = (cents: number) => (cents === 0 ? "" : formatAmountInputOnBlur(String(cents / 100).replace(".", ",")));
/** Beträge stehen ohne Vorzeichen im Formular. Nur eine erstattete Steuer hat ein Minus. */
const toAmountField = (tx: DepotTransaction) => toField(tx.type === "tax" ? -tx.amount_cents : Math.abs(tx.amount_cents));

/** Alle Depotvorgänge von Hand erfassen oder ändern. Der Bestand ergibt sich daraus von selbst. */
export function TransactionDialog({ depots, securities, transaction: edited, onClose }: Props) {
  const { t } = useTranslation(["depot", "app"]);
  const queryClient = useQueryClient();
  const currency = useSettingsStore((s) => s.currency);
  const [type, setType] = useState<FormType>(edited?.type ?? "buy");
  const [depotId, setDepotId] = useState(String(edited?.asset_id ?? depots[0]?.id ?? ""));
  const [targetId, setTargetId] = useState(String(depots.find((d) => String(d.id) !== depotId)?.id ?? ""));
  const [security, setSecurity] = useState<SecurityValue>({ isin: edited?.isin ?? "", name: edited?.name ?? "" });
  const [date, setDate] = useState(edited?.trade_date ?? todayIso());
  const [shares, setShares] = useState(edited && parseShares(edited.shares) ? formatShares(Math.abs(parseShares(edited.shares))) : "");
  const [ratio, setRatio] = useState("");
  const [amount, setAmount] = useState(edited ? toAmountField(edited) : "");
  const [fee, setFee] = useState(toField(edited?.fee_cents ?? 0));
  const [tax, setTax] = useState(toField(edited?.tax_cents ?? 0));
  const [note, setNote] = useState(edited?.note ?? "");
  const [saving, setSaving] = useState(false);

  const isCommon = (COMMON as readonly FormType[]).includes(type);
  const needsShares = NEEDS_SHARES.has(type);
  // Beim Split steht in der Buchung der Zugang an Stücken. Bearbeitet wird er wieder als Verhältnis.
  const showRatio = type === "split";
  const hasTrade = type === "buy" || type === "sell";
  const complete =
    (SECURITY_OPTIONAL.has(type) || isSecurityComplete(security)) &&
    (!needsShares || shares.trim()) &&
    (!NEEDS_AMOUNT.has(type) || amount.trim()) &&
    (!showRatio || ratio.trim()) &&
    (type !== "move" || (targetId && targetId !== depotId));

  async function buildInputs(): Promise<DepotTransactionInput[]> {
    const isin = security.isin.trim().toUpperCase() || null;
    const base = {
      asset_id: Number(depotId),
      trade_date: date,
      isin,
      name: security.name.trim(),
      currency,
      external_id: edited?.external_id ?? null,
      note: note.trim(),
      fee_cents: hasTrade ? parseAmountToCentsOrZero(fee) : 0,
      tax_cents: type === "sell" || type === "dividend" ? parseAmountToCentsOrZero(tax) : 0,
    };
    const count = needsShares ? parseTypedNumber(shares) : 0;
    if (needsShares && count <= 0) throw new Error(t("transaction.sharesInvalid"));
    const cents = WITHOUT_AMOUNT.has(type) ? 0 : Math.abs(parseAmountToCentsOrZero(amount));

    if (type === "split" || type === "move") {
      const rows = (await listDepotTransactions(base.asset_id)).filter((row) => row.id !== edited?.id);
      const held = sharesOn(rows, isin!, date);
      if (held <= SHARE_EPSILON) throw new Error(t("transaction.nothingHeld"));
      if (type === "split") {
        const factor = parseTypedNumber(ratio);
        if (factor <= 0) throw new Error(t("transaction.ratioInvalid"));
        return [{ ...base, type, shares: splitDelta(rows, isin!, date, factor), amount_cents: 0 }];
      }
      if (count > held + SHARE_EPSILON) throw new Error(t("transaction.tooMany", { shares: formatShares(held) }));
      const cost = transferCost(rows, isin!, date, count);
      return [
        { ...base, type: "transfer_out", shares: count, amount_cents: cost },
        { ...base, type: "transfer_in", shares: count, amount_cents: -cost, asset_id: Number(targetId) },
      ];
    }
    if (NEEDS_AMOUNT.has(type) && parseAmountToCents(amount) === 0) throw new Error(t("transaction.amountInvalid"));
    // Eine erstattete Steuer wird mit Minus eingetragen.
    const taxSign = type === "tax" && parseAmountToCents(amount) > 0 ? -1 : 1;
    return [{ ...base, type, shares: count, amount_cents: OUTGOING.has(type) ? -cents : cents * taxSign }];
  }

  async function handleSave() {
    setSaving(true);
    try {
      const inputs = await buildInputs();
      if (edited) await updateDepotTransaction(edited.id, inputs[0]);
      else await createDepotTransactions(inputs);
      toast.success(edited ? t("transaction.updated") : t("transaction.saved"));
      await queryClient.invalidateQueries();
      onClose();
      const isKnown = securities.some((s) => s.isin === inputs[0].isin);
      if (!isKnown && (await refreshPrices(true)).updated > 0) await queryClient.invalidateQueries();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setSaving(false);
    }
  }

  const moreOptions = MORE.filter((option) => (option !== "move" || (depots.length > 1 && !edited)) && (option !== "interest" || edited?.type === "interest"));
  const amountLabel =
    type === "buy" ? t("transaction.paid") : type === "transfer_in" ? t("transaction.costBasis") : type === "fee" || type === "tax" ? t("transactions.amount") : t("transaction.received");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-[500px] overflow-y-auto">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave();
          }}
        >
          <DialogHeader>
            <DialogTitle>{edited ? t("transaction.titleEdit") : t("transaction.title")}</DialogTitle>
            <DialogDescription>{t("transaction.description")}</DialogDescription>
          </DialogHeader>

          <Segmented
            label={t("transaction.type")}
            value={isCommon ? type : "more"}
            options={[...COMMON.map((option) => ({ value: option, label: t(`types.${option}`) })), { value: "more" as const, label: t("transaction.more") }]}
            onChange={(value) => setType(value === "more" ? "transfer_in" : value)}
            className="flex w-full [&>button]:flex-1"
          />
          {!isCommon && (
            <div className="space-y-1.5">
              <Label htmlFor="tx-type">{t("transaction.type")}</Label>
              <Select value={type} onValueChange={(value) => setType(value as FormType)}>
                <SelectTrigger id="tx-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {moreOptions.map((option) => (
                    <SelectItem key={option} value={option}>
                      {t(`types.${option}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {(depots.length > 1 || type === "move") && (
            <div className="grid grid-cols-2 gap-3">
              <DepotSelect id="tx-depot" label={type === "move" ? t("transaction.from") : t("transaction.depot")} value={depotId} depots={depots} onChange={setDepotId} />
              {type === "move" && <DepotSelect id="tx-target" label={t("transaction.to")} value={targetId} depots={depots} onChange={setTargetId} />}
            </div>
          )}

          <SecurityFields idPrefix="tx" value={security} known={securities} onChange={setSecurity} />

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tx-date">{t("transaction.date")}</Label>
              <DateInput id="tx-date" value={date} max={todayIso()} onChange={setDate} />
            </div>
            {needsShares && (
              <div className="space-y-1.5">
                <Label htmlFor="tx-shares">{t("columns.shares")}</Label>
                <Input id="tx-shares" inputMode="decimal" value={shares} onChange={(e) => setShares(e.target.value)} />
              </div>
            )}
            {showRatio && (
              <div className="space-y-1.5">
                <Label htmlFor="tx-ratio">{t("transaction.ratio")}</Label>
                <Input id="tx-ratio" inputMode="decimal" placeholder="4" value={ratio} onChange={(e) => setRatio(e.target.value)} />
              </div>
            )}
            {!WITHOUT_AMOUNT.has(type) && (
              <div className="space-y-1.5">
                <Label htmlFor="tx-amount">{amountLabel}</Label>
                <AmountInput id="tx-amount" value={amount} onChange={setAmount} />
              </div>
            )}
            {hasTrade && (
              <div className="space-y-1.5">
                <Label htmlFor="tx-fee">{t("transaction.fee")}</Label>
                <AmountInput id="tx-fee" value={fee} placeholder="0,00" onChange={setFee} />
              </div>
            )}
            {(type === "sell" || type === "dividend") && (
              <div className="space-y-1.5">
                <Label htmlFor="tx-tax">{t("transaction.tax")}</Label>
                <AmountInput id="tx-tax" value={tax} placeholder="0,00" onChange={setTax} />
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tx-note">{t("transaction.note")}</Label>
            <Input id="tx-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <p className="text-xs text-subtle">{t(`transaction.hints.${type}`)}</p>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("app:common.cancel")}
            </Button>
            <Button type="submit" disabled={saving || !complete}>
              {edited ? t("modal.save") : t("transaction.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DepotSelect(props: { id: string; label: string; value: string; depots: AssetWithOwners[]; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {props.depots.map((d) => (
            <SelectItem key={d.id} value={String(d.id)}>
              {d.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
