import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, Landmark, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDate, type DisplayDateFormat } from "@/lib/dates";
import { translateSteuerThemaName } from "@/lib/steuerThemen";
import { translateCategoryName } from "@/hooks/useCategories";
import { formatEur } from "@/lib/money";
import { cn } from "@/lib/utils";
import { saveCsv, toCsv } from "@/lib/csv";
import { showErrorToast } from "@/lib/errorToast";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  getSteuerTransactions,
  listSteuerThemen,
  listSteuerYears,
  type SteuerThema,
  type SteuerTransaction,
} from "@/db/repositories/steuer";
import { SteuerThemaEditorModal } from "@/features/steuer/SteuerThemaEditorModal";
import { TransactionDrawer } from "@/features/transaktionen/components/TransactionDrawer";

function categoryLabel(tx: SteuerTransaction, t: any): string {
  if (!tx.categoryName) return t("uncategorized");
  const name = translateCategoryName({ name: tx.categoryName, template_key: tx.categoryTemplateKey });
  if (!tx.parentCategoryName) return name;
  const parentName = translateCategoryName({ name: tx.parentCategoryName, template_key: tx.parentCategoryTemplateKey });
  return `${parentName} · ${name}`;
}

function exportTransactions(filename: string, transactions: SteuerTransaction[], headers: string[], t: any) {
  const rows = transactions.map((tx) => [
    tx.booking_date,
    tx.assetName,
    tx.counterparty,
    tx.purpose ?? "",
    (tx.amount_cents / 100).toFixed(2).replace(".", ","),
    categoryLabel(tx, t),
    tx.contractName ?? "",
    tx.contractYearSumCents !== null && tx.contractYearSumCents !== undefined
      ? (tx.contractYearSumCents / 100).toFixed(2).replace(".", ",")
      : "",
  ]);
  saveCsv(filename, toCsv(headers, rows)).catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e)));
}

function TopicBlock({
  thema,
  transactions,
  expanded,
  onToggle,
  onEdit,
  onSelectTransaction,
  dateDisplayFormat,
  t,
}: {
  thema: SteuerThema;
  transactions: SteuerTransaction[];
  expanded: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onSelectTransaction: (tx: SteuerTransaction) => void;
  dateDisplayFormat: DisplayDateFormat;
  t: any;
}) {
  const sum = transactions.reduce((total, tx) => total + tx.amount_cents, 0);
  const themaName = translateSteuerThemaName(thema);

  return (
    <section>
      <div className="flex items-center gap-2 py-2 pl-3 pr-3">
        <button
          type="button"
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={onToggle}
        >
          <ChevronDown className={cn("size-4 shrink-0 text-subtle transition-transform", !expanded && "-rotate-90")} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-ink">{themaName}</span>
            <span className="block text-xs text-subtle">{t("bookings", { count: transactions.length })}</span>
          </span>
          <span className={cn("num shrink-0 text-sm", transactions.length > 0 ? "font-medium text-ink" : "text-subtle/60")}>{transactions.length > 0 ? formatEur(sum) : "–"}</span>
        </button>
        {/* Leere Themen bleiben ruhig. Der Platz bleibt frei, damit die Beträge untereinander stehen. */}
        <div className="flex w-[76px] shrink-0 gap-1">
          {transactions.length > 0 && (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("export", { name: themaName })}
                onClick={() => exportTransactions(`steuer-${themaName.toLowerCase().replace(/\s+/g, "-")}`, transactions, [t("headers.date"), t("headers.account"), t("headers.counterparty"), t("headers.purpose"), t("headers.amount"), t("headers.category"), t("headers.contract"), t("headers.contractYearSum")], t)}
              >
                <Download className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={t("edit", { name: themaName })} onClick={onEdit}>
                <Pencil className="size-4" />
              </Button>
            </>
          )}
        </div>
      </div>

      {expanded && (
        <div className="px-5 pb-4">
          {transactions.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pl-7">
              <p className="text-sm text-subtle">{t("noTransactions")}</p>
              <Button variant="ghost" size="sm" aria-label={t("edit", { name: themaName })} onClick={onEdit}>
                <Pencil className="size-4" />
                {t("app:common.edit")}
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-xs text-subtle">
                  <tr className="border-b border-border">
                    <th className="py-2 text-left font-medium">{t("headers.date")}</th>
                    <th className="py-2 text-left font-medium">{t("headers.counterparty")}</th>
                    <th className="py-2 text-left font-medium">{t("headers.category")}</th>
                    <th className="py-2 text-left font-medium">{t("headers.contract")}</th>
                    <th className="py-2 text-right font-medium">{t("headers.amount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => (
                    <tr
                      key={tx.id}
                      className="cursor-pointer border-b border-border hover:bg-fill/50 last:border-0"
                      onClick={() => onSelectTransaction(tx)}
                    >
                      <td className="py-2 text-subtle">{formatDate(tx.booking_date, dateDisplayFormat)}</td>
                      <td className="py-2 text-ink">
                        <div>{tx.counterparty}</div>
                        {tx.purpose && <div className="max-w-[320px] truncate text-xs text-subtle">{tx.purpose}</div>}
                      </td>
                      <td className="py-2 text-subtle">{categoryLabel(tx, t)}</td>
                      <td className="py-2 text-subtle">
                        {tx.contractName ? (
                          <>
                            {tx.contractName}
                            <div className="text-xs">
                              {t("contractYearSum", { sum: formatEur(tx.contractYearSumCents ?? 0) })}
                            </div>
                          </>
                        ) : (
                          "–"
                        )}
                      </td>
                      <td className="num py-2 text-right font-medium text-ink">{formatEur(tx.amount_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Bis Ende Juli geht es meist um die Erklärung für das Vorjahr, danach sammelt man schon für das laufende. */
function defaultYear(): number {
  const today = new Date();
  return today.getMonth() < 7 ? today.getFullYear() - 1 : today.getFullYear();
}

export function SteuerPage() {
  const { t } = useTranslation(["steuer", "app"]);
  const queryClient = useQueryClient();
  const dateDisplayFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [year, setYear] = useState(defaultYear);
  const [search, setSearch] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<SteuerThema | null>(null);
  const [drawerTx, setDrawerTx] = useState<SteuerTransaction | null>(null);
  const [showAllHits, setShowAllHits] = useState(false);

  const { data: years } = useQuery({
    queryKey: ["steuer-years"],
    queryFn: listSteuerYears,
  });
  const { data: themen } = useQuery({
    queryKey: ["steuer-themen"],
    queryFn: listSteuerThemen,
  });
  const { data: topicTransactions } = useQuery({
    queryKey: ["steuer-topic-transactions", year, themen?.map((thema) => thema.id)],
    queryFn: async () => {
      const entries = await Promise.all(
        (themen ?? []).map(async (thema) => [thema.id, await getSteuerTransactions(year, thema)] as const),
      );
      return Object.fromEntries(entries);
    },
    enabled: !!themen,
  });
  const { data: searchResults } = useQuery({
    queryKey: ["steuer-search", year, search],
    queryFn: () => getSteuerTransactions(year, null, search),
  });

  const allTopicTransactions = useMemo(
    () => Object.values(topicTransactions ?? {}).flat(),
    [topicTransactions],
  );
  const topicTotal = allTopicTransactions.reduce((sum, tx) => sum + tx.amount_cents, 0);
  const visibleYears = years && years.length > 0 ? years : [year];

  const searchTotal = useMemo(
    () => (searchResults ?? []).reduce((sum, tx) => sum + tx.amount_cents, 0),
    [searchResults],
  );

  const visibleSearchResults = useMemo(() => {
    if (!searchResults) return [];
    if (showAllHits) return searchResults;
    return searchResults.slice(0, 20);
  }, [searchResults, showAllHits]);

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["steuer-themen"] });
    void queryClient.invalidateQueries({ queryKey: ["steuer-topic-transactions"] });
    void queryClient.invalidateQueries({ queryKey: ["steuer-search"] });
  }

  function toggleExpanded(id: number) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} details={[year, `${themen?.length ?? 0} ${t("topics")}`, formatEur(topicTotal)]}>
          <Select value={String(year)} onValueChange={(value) => setYear(Number(value))}>
            <SelectTrigger className="w-[120px]" aria-label={t("yearSelect")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {visibleYears.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            onClick={() => exportTransactions(`steuer-${year}-gesamt`, searchResults ?? [], [t("headers.date"), t("headers.account"), t("headers.counterparty"), t("headers.purpose"), t("headers.amount"), t("headers.category"), t("headers.contract"), t("headers.contractYearSum")], t)}
          >
            <Download className="size-4" />
            {t("exportAll")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setEditing(null);
              setEditorOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t("topicAdd")}
          </Button>
      </PageHeader>

      <div className="relative max-w-lg">
        <Input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setShowAllHits(false);
          }}
          placeholder={t("search.placeholder")}
        />
      </div>

      {search.trim() !== "" && (
        <section className="card p-5">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-semibold text-ink">{t("search.title")}</h2>
            <span className="num text-xs text-subtle">{t("summary", { count: searchResults?.length ?? 0, sum: formatEur(searchTotal) })}</span>
          </div>
          <div className="divide-y divide-border/60">
            {visibleSearchResults.map((tx) => (
              <button
                key={tx.id}
                type="button"
                className="row-link flex items-center justify-between gap-3 py-2 text-left text-sm"
                onClick={() => setDrawerTx(tx)}
              >
                <span className="min-w-0">
                  <span className="block truncate text-ink">{tx.counterparty}</span>
                  <span className="block truncate text-xs text-subtle">
                    {formatDate(tx.booking_date, dateDisplayFormat)} · {categoryLabel(tx, t)}
                  </span>
                </span>
                <span className="num shrink-0 font-medium text-ink">{formatEur(tx.amount_cents)}</span>
              </button>
            ))}
          </div>
          {searchResults?.length === 0 && <p className="text-sm text-subtle">{t("search.noResults")}</p>}
          {(searchResults ?? []).length > 20 && !showAllHits && (
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => setShowAllHits(true)}>
              {t("search.allResults", { count: (searchResults ?? []).length })}
            </Button>
          )}
        </section>
      )}

      <div className="card divide-y divide-border/60">
        {(themen ?? []).map((thema) => (
          <TopicBlock
            key={thema.id}
            thema={thema}
            transactions={topicTransactions?.[thema.id] ?? []}
            expanded={expandedIds.has(thema.id)}
            onToggle={() => toggleExpanded(thema.id)}
            onEdit={() => {
              setEditing(thema);
              setEditorOpen(true);
            }}
            onSelectTransaction={(tx) => setDrawerTx(tx)}
            dateDisplayFormat={dateDisplayFormat}
            t={t}
          />
        ))}
        {(!themen || themen.length === 0) && (
          <div className="p-8 text-center">
            <Landmark className="mx-auto size-8 text-brand" />
            <h2 className="mt-3 font-semibold tracking-tight text-lg text-ink">{t("noTopics")}</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-subtle">
              {t("noTopicsDesc")}
            </p>
          </div>
        )}
      </div>

      <SteuerThemaEditorModal
        open={editorOpen}
        thema={editing}
        onOpenChange={(open) => {
          setEditorOpen(open);
          if (!open) setEditing(null);
        }}
        onSaved={invalidate}
      />

      {drawerTx && (
        <TransactionDrawer
          transaction={drawerTx}
          onOpenChange={(open: boolean) => !open && setDrawerTx(null)}
          onSaved={invalidate}
        />
      )}
    </div>
  );
}
