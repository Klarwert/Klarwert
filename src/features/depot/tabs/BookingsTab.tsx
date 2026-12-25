import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Search } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/Card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AssetWithOwners } from "@/db/repositories/assets";
import type { DepotTransaction } from "@/db/types";
import type { SecurityValue } from "@/features/depot/components/SecurityFields";
import { TransactionTable } from "@/features/depot/components/TransactionTable";
import { saveCsv, toCsv } from "@/lib/csv";
import { todayIso } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";

const ALL = "all";
const euro = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

interface Props {
  transactions: DepotTransaction[];
  depots: AssetWithOwners[];
  securities: SecurityValue[];
}

export function BookingsTab({ transactions, depots, securities }: Props) {
  const { t } = useTranslation("depot");
  const [search, setSearch] = useState("");
  const [type, setType] = useState<string>(ALL);

  const query = search.trim().toLowerCase();
  const visible = transactions.filter(
    (tx) => (type === ALL || tx.type === type) && (query === "" || [tx.name, tx.isin, tx.note].some((text) => text?.toLowerCase().includes(query))),
  );
  const types = [...new Set(transactions.map((tx) => tx.type))];

  async function handleExport() {
    const headers = [t("transaction.date"), t("transaction.type"), "ISIN", t("transaction.name"), t("columns.shares"), t("transactions.amount"), t("breakdown.fees"), t("breakdown.taxes"), t("modal.currencyLabel"), t("transaction.depot"), t("transaction.note")];
    const rows = visible.map((tx) => [
      tx.trade_date,
      t(`types.${tx.type}`),
      tx.isin ?? "",
      tx.name,
      tx.shares.replace(".", ","),
      euro(tx.amount_cents),
      euro(tx.fee_cents),
      euro(tx.tax_cents),
      tx.currency,
      depots.find((d) => d.id === tx.asset_id)?.name ?? "",
      tx.note,
    ]);
    try {
      if (await saveCsv(`depot-${todayIso()}`, toCsv(headers, rows))) toast.success(t("transactions.exported"));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <Card
      title={t("transactions.title")}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden="true" />
            <Input className="h-8 w-48 pl-8" value={search} placeholder={t("transactions.search")} aria-label={t("transactions.search")} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="h-8 w-auto gap-2" aria-label={t("transaction.type")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value={ALL}>{t("transactions.allTypes")}</SelectItem>
              {types.map((option) => (
                <SelectItem key={option} value={option}>
                  {t(`types.${option}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="ghost" size="icon" className="size-8" aria-label={t("transactions.export")} title={t("transactions.export")} onClick={() => void handleExport()}>
            <Download className="size-4" />
          </Button>
        </div>
      }
    >
      {visible.length === 0 ? (
        <p className="text-sm text-subtle">{t("transactions.none")}</p>
      ) : (
        <TransactionTable transactions={visible} depots={depots} securities={securities} previewRows={25} />
      )}
    </Card>
  );
}
