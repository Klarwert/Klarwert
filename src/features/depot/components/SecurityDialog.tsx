import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChartLine, Loader2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AmountInput } from "@/components/AmountInput";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { deleteDepotPosition, listDepotPositions, upsertDepotPrice } from "@/db/repositories/depot";
import { listDepotTransactions } from "@/db/repositories/depotTransactions";
import { setAssetClass, setSymbol } from "@/db/repositories/securities";
import type { AssetClass, DepotPosition } from "@/db/types";
import { useTimeText } from "@/hooks/useTimeText";
import { formatDate, todayIso } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatEur, formatEurSigned, formatPercent, formatShares, formatUnitPrice, parseTypedNumber, toUnitPriceCents } from "@/lib/money";
import { wknOf } from "@/lib/portfolio/bookings";
import { parseShares } from "@/lib/portfolio/ledger";
import type { ReportPosition } from "@/lib/portfolio/report";
import { getQuoteSettings, refreshPrices } from "@/lib/quotes";
import { useSettingsStore } from "@/stores/settingsStore";
import { DepotPositionModal } from "./DepotPositionModal";
import { PriceHistory } from "./PriceHistory";
import { SecurityExposure } from "./SecurityExposure";
import type { SecurityValue } from "./SecurityFields";
import { TransactionTable } from "./TransactionTable";

const ASSET_CLASSES: AssetClass[] = ["etf", "stock", "fund", "bond", "crypto", "commodity", "other"];

interface Props {
  position: ReportPosition;
  depots: AssetWithOwners[];
  securities: SecurityValue[];
  onCompare: (security: SecurityValue) => void;
  onClose: () => void;
}

/** Alles zu einem Wertpapier: Ergebnis, Anlageklasse, Kurs von Hand und die zugehörigen Buchungen. */
export function SecurityDialog({ position, depots, securities, onCompare, onClose }: Props) {
  const { t } = useTranslation(["depot", "app"]);
  const queryClient = useQueryClient();
  const currency = useSettingsStore((s) => s.currency);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const describeTime = useTimeText();
  const [price, setPrice] = useState("");
  const [symbol, setSymbolText] = useState(position.symbol ?? "");
  const [checking, setChecking] = useState(false);
  const wkn = wknOf(position.isin);
  const { data: quotes } = useQuery({ queryKey: ["quote-settings"], queryFn: getQuoteSettings });
  const [editing, setEditing] = useState<DepotPosition | null>(null);
  const [deleting, setDeleting] = useState<DepotPosition | null>(null);

  const { data: transactions } = useQuery({
    queryKey: ["depot-transactions", position.isin],
    queryFn: async () => (await listDepotTransactions()).filter((tx) => tx.isin === position.isin),
  });
  const { data: manual } = useQuery({
    queryKey: ["depot-positions", position.isin],
    queryFn: async () =>
      (await Promise.all(position.assetIds.map((id) => listDepotPositions(id)))).flat().filter((p) => p.isin === position.isin && p.source === "manual"),
  });

  async function change(action: () => Promise<void>, message: string) {
    try {
      await action();
      await queryClient.invalidateQueries();
      toast.success(message);
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  async function saveSymbol() {
    setChecking(true);
    try {
      await setSymbol(position.isin, symbol.trim().toUpperCase(), currency);
      const failed = (await refreshPrices(true)).failed.find((f) => f.isin === position.isin);
      await queryClient.invalidateQueries();
      if (failed) toast.warning(t("security.symbolFailed", { symbol: symbol.trim().toUpperCase() }));
      else toast.success(t("security.symbolSaved"));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setChecking(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-[720px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{position.name}</DialogTitle>
          <DialogDescription className="num select-text">
            ISIN {position.isin}
            {wkn && ` · WKN ${wkn}`}
          </DialogDescription>
        </DialogHeader>
        <div>
          <Button variant="outline" size="sm" onClick={() => onCompare({ isin: position.isin, name: position.name })}>
            <ChartLine />
            {t("compare.open")}
          </Button>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <Fact label={t("columns.value")} value={formatEur(position.valueCents)} />
          <Fact label={t("security.cost")} value={formatEur(position.costCents)} />
          <Fact
            label={t("security.gain")}
            value={position.costCents === 0 ? "–" : formatEurSigned(position.gainCents)}
            detail={position.gainRatio === null ? undefined : formatPercent(position.gainRatio, { signed: true })}
          />
          <Fact label={t("security.dividends")} value={formatEur(position.dividendsCents)} />
        </dl>

        <PriceHistory position={position} depotIds={depots.map((d) => d.id)} transactions={transactions ?? []} />

        <SecurityExposure position={position} />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="security-class">{t("security.assetClass")}</Label>
            <Select
              value={position.assetClass}
              onValueChange={(value) => void change(() => setAssetClass(position.isin, value as AssetClass), t("security.classSaved"))}
            >
              <SelectTrigger id="security-class">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASSET_CLASSES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {t(`assetClass.${c}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <form
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void change(async () => {
                await upsertDepotPrice(position.isin, todayIso(), toUnitPriceCents(parseTypedNumber(price)), currency);
                setPrice("");
              }, t("security.priceSaved"));
            }}
          >
            <Label htmlFor="security-price">{t("security.manualPrice")}</Label>
            <div className="flex gap-2">
              <AmountInput
                id="security-price"
                value={price}
                onChange={setPrice}
                placeholder={position.priceCents === null ? "0,00" : formatUnitPrice(position.priceCents)}
              />
              <Button type="submit" variant="outline" disabled={!price.trim()}>
                {t("modal.save")}
              </Button>
            </div>
            <p className="text-xs text-subtle">
              {position.quotedAt ? t("security.lastQuote", { when: describeTime(position.quotedAt) }) : position.priceDate ? t("security.lastPrice", { date: formatDate(position.priceDate, dateFormat) }) : t("security.noPrice")}
            </p>
          </form>
          {quotes?.enabled && quotes.providerId !== "manual" && (
            <form
              className="space-y-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void saveSymbol();
              }}
            >
              <Label htmlFor="security-symbol">{t("security.symbol")}</Label>
              <div className="flex gap-2">
                <Input id="security-symbol" value={symbol} maxLength={24} autoComplete="off" spellCheck={false} placeholder={t("security.symbolPlaceholder")} onChange={(e) => setSymbolText(e.target.value)} />
                <Button type="submit" variant="outline" disabled={checking || symbol.trim().toUpperCase() === (position.symbol ?? "")}>
                  {checking && <Loader2 className="animate-spin" />}
                  {t("modal.save")}
                </Button>
              </div>
              <p className="text-xs text-subtle">{t("security.symbolHint")}</p>
            </form>
          )}
        </div>
        {position.costCents === 0 && <p className="rounded-control bg-fill/60 px-3 py-2 text-sm text-subtle">{t("security.noCost")}</p>}

        {manual && manual.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-ink">{t("security.manualPositions")}</h3>
            <ul className="divide-y divide-border/60">
              {manual.map((p) => (
                <li key={p.id} className="flex items-center gap-2 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate text-ink">
                    {depots.find((d) => d.id === p.asset_id)?.name} · {formatShares(parseShares(p.shares_amount))} {t("columns.shares")}
                  </span>
                  <Button variant="ghost" size="icon" aria-label={t("modal.titleEdit")} onClick={() => setEditing(p)}>
                    <Pencil className="size-4" />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={t("security.deletePosition")} onClick={() => setDeleting(p)}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {transactions && transactions.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-ink">{t("transactions.title")}</h3>
            <TransactionTable transactions={transactions} depots={depots} securities={securities} showSecurity={false} />
          </section>
        )}

        {editing && (
          <DepotPositionModal
            open
            assetId={editing.asset_id}
            position={editing}
            onOpenChange={(open) => !open && setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void queryClient.invalidateQueries();
            }}
          />
        )}
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t("security.deleteTitle", { name: position.name })}
          description={t("security.deleteDescription")}
          confirmLabel={t("app:common.delete")}
          cancelLabel={t("app:common.cancel")}
          variant="destructive"
          onConfirm={() => {
            if (!deleting) return;
            void change(() => deleteDepotPosition(deleting.id), t("deleted", { name: position.name })).then(onClose);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function Fact({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div>
      <dt className="text-xs text-subtle">{label}</dt>
      <dd className="num text-ink">{value}</dd>
      {detail && <dd className="num text-xs text-subtle">{detail}</dd>}
    </div>
  );
}
