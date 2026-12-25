import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import type { AssetWithOwners } from "@/db/repositories/assets";
import { deleteDepotTransaction } from "@/db/repositories/depotTransactions";
import type { DepotTransaction } from "@/db/types";
import { formatDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatEurSigned, formatShares } from "@/lib/money";
import { parseShares } from "@/lib/portfolio/ledger";
import { useSettingsStore } from "@/stores/settingsStore";
import type { SecurityValue } from "./SecurityFields";
import { TransactionDialog } from "./TransactionDialog";

interface Props {
  transactions: DepotTransaction[];
  depots: AssetWithOwners[];
  securities: SecurityValue[];
  showSecurity?: boolean;
  /** Anzahl Zeilen, bevor „Alle anzeigen“ erscheint */
  previewRows?: number;
}

/** Depotbuchungen, neueste zuerst. Abgerufene Buchungen sind schreibgeschützt, sie kämen sonst wieder. */
export function TransactionTable({ transactions, depots, securities, showSecurity = true, previewRows = 8 }: Props) {
  const { t } = useTranslation(["depot", "app"]);
  const queryClient = useQueryClient();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [showAll, setShowAll] = useState(false);
  const [deleting, setDeleting] = useState<DepotTransaction | null>(null);
  const [editing, setEditing] = useState<DepotTransaction | null>(null);
  const sorted = [...transactions].reverse();
  const visible = showAll ? sorted : sorted.slice(0, previewRows);

  async function handleDelete() {
    if (!deleting) return;
    try {
      await deleteDepotTransaction(deleting.id);
      await queryClient.invalidateQueries();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-subtle">
            <th className="py-2 pr-3 font-medium">{t("transaction.date")}</th>
            <th className="py-2 pr-3 font-medium">{t("transaction.type")}</th>
            {showSecurity && <th className="py-2 pr-3 font-medium">{t("columns.security")}</th>}
            <th className="py-2 pr-3 text-right font-medium">{t("columns.shares")}</th>
            <th className="py-2 pr-3 text-right font-medium">{t("transactions.amount")}</th>
            <th className="w-20 py-2">
              <span className="sr-only">{t("transactions.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {visible.map((tx) => (
            <tr key={tx.id} className="group border-b border-border/50 last:border-0">
              <td className="num whitespace-nowrap py-2 pr-3 text-subtle">{formatDate(tx.trade_date, dateFormat)}</td>
              <td className="py-2 pr-3 text-ink">{t(`types.${tx.type}`)}</td>
              {showSecurity && (
                <td className="max-w-[260px] py-2 pr-3 text-ink">
                  <span className="block truncate">{tx.name || tx.isin}</span>
                  {tx.note && <span className="block truncate text-xs text-subtle">{tx.note}</span>}
                </td>
              )}
              <td className="num py-2 pr-3 text-right text-subtle">{parseShares(tx.shares) ? formatShares(parseShares(tx.shares)) : ""}</td>
              <td className="num whitespace-nowrap py-2 pr-3 text-right text-ink">{tx.amount_cents === 0 ? "" : formatEurSigned(tx.amount_cents)}</td>
              <td className="whitespace-nowrap py-1 text-right opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                {tx.source !== "sync" && (
                  <>
                    <Button variant="ghost" size="icon" className="size-8" aria-label={t("transaction.titleEdit")} onClick={() => setEditing(tx)}>
                      <Pencil className="size-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="size-8" aria-label={t("transactions.delete")} onClick={() => setDeleting(tx)}>
                      <Trash2 className="size-4" />
                    </Button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > previewRows && (
        <button type="button" className="mt-2 text-sm font-medium text-brand" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t("transactions.showLess") : t("transactions.showAll", { count: sorted.length })}
        </button>
      )}
      {editing && <TransactionDialog depots={depots} securities={securities} transaction={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("transactions.deleteTitle")}
        description={t("transactions.deleteDescription")}
        confirmLabel={t("app:common.delete")}
        cancelLabel={t("app:common.cancel")}
        variant="destructive"
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
