import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  ChevronsUpDown,
  Columns3,
  Download,
  Filter,
  History,
  MoreHorizontal,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PeriodSwitcher } from "@/components/PeriodSwitcher";
import { AMOUNT_COLUMNS, CORE_OPTIONAL_COLUMNS, buildDynamicOptionalColumns, columnLabel, splitAmount, useColumnVisibility } from "@/hooks/useColumnVisibility";
import { useAccountAndPerson } from "@/components/FilterMenu";
import { getPeriodRange, type DateRange } from "@/lib/periods";
import { useNavigationStore } from "@/stores/navigationStore";
import { usePeriodStore } from "@/stores/periodStore";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useAssets } from "@/hooks/useAssets";
import { useCategories, translateCategoryName } from "@/hooks/useCategories";
import { useTags } from "@/hooks/useTags";
import { useCollections } from "@/hooks/useCollections";
import { useContracts } from "@/hooks/useContracts";
import { useSparzwecke } from "@/hooks/useSparzwecke";
import { listAllMerchants } from "@/db/repositories/merchants";
import { reorderRules } from "@/db/repositories/rules";
import { addTagToTransactions } from "@/db/repositories/transactions";
import { addTransactionsToCollection } from "@/db/repositories/collections";
import {
  confirmTransferPair,
  countTransactions,
  getTransactionTotals,
  dismissTransferPair,
  listTransactions,
  type TransactionFilter,
  type TransactionWithTags,
} from "@/db/repositories/transactions";
import { getCurrentBalances } from "@/db/repositories/networth";
import { listHistory, undoSoftDelete } from "@/db/repositories/historyLog";
import { useRefreshNotifications } from "@/features/benachrichtigungen/useRefreshNotifications";
import { TransferSuggestionPopover } from "@/features/transaktionen/components/TransferSuggestionPopover";
import { applyBulkFieldUpdate, undoBulkFieldUpdate, undoBulkJoinAdd } from "@/lib/transactionBulkActions";
import { kindOf, setTransactionKind, type TransactionKind } from "@/lib/transactionKind";
import { KIND_TOAST, offerToRemember } from "@/features/transaktionen/rememberKind";
import { shownPayee } from "@/lib/merchant-match";
import { cn } from "@/lib/utils";
import { formatEur, formatEurSigned } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { useSettingsStore } from "@/stores/settingsStore";
import { saveCsv, toCsv } from "@/lib/csv";
import { showErrorToast } from "@/lib/errorToast";
import { useTranslation } from "react-i18next";
import { TransactionDrawer } from "@/features/transaktionen/components/TransactionDrawer";
import { CreateTransactionModal } from "@/features/transaktionen/components/CreateTransactionModal";
import {
  amountLimit,
  DetailFilterModal,
  EMPTY_DETAIL_FILTER,
  TRISTATE_KEYS,
  type DetailFilterState,
} from "@/features/transaktionen/components/DetailFilterModal";
import { BulkActionBar } from "@/features/transaktionen/components/BulkActionBar";
import { AufraeumModus } from "@/features/transaktionen/components/AufraeumModus";
import { toast } from "sonner";

type SortBy = "booking_date" | "counterparty" | "category_id" | "amount_cents";

/** Häufige Filter zum Antippen. Sie stellen dasselbe ein wie die Schalter im Filterfenster. */
const QUICK_FILTERS = [
  { key: "uncategorized", value: "only", label: "uncategorized" },
  { key: "reviewed", value: "without", label: "unreviewed" },
  { key: "transfer", value: "only", label: "transfers" },
  { key: "saving", value: "only", label: "savings" },
] as const;

const SHOW_DEPOT_KEY = "thesarium.transactions.showDepot";

const UNDOABLE_ACTION_TYPES = new Set(["bulk_field_update", "bulk_join_add", "rule_reorder", "soft_delete"]);

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ChevronsUpDown className="size-3.5 opacity-40" />;
  return dir === "asc" ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />;
}

function extraField(t: TransactionWithTags, key: string): string {
  if (!t.extra_fields_json) return "";
  try {
    const obj = JSON.parse(t.extra_fields_json) as Record<string, string>;
    return obj[key] ?? "";
  } catch {
    return "";
  }
}

/** Zahlt jemand mit PayPal, zählt der Laden. */
function Payee({ tx }: { tx: TransactionWithTags }) {
  const { t } = useTranslation("transaktionen");
  const { name, via } = shownPayee(tx);
  return (
    <>
      {name}
      {via && <span className="ml-1.5 whitespace-nowrap text-xs text-subtle">{t("viaProvider", { name: via })}</span>}
    </>
  );
}

interface SortHeaderProps {
  column: SortBy;
  label: string;
  sortBy: SortBy;
  sortDir: "asc" | "desc";
  onSort: (column: SortBy) => void;
  alignRight?: boolean;
}

function SortHeader({ column, label, sortBy, sortDir, onSort, alignRight }: SortHeaderProps) {
  const active = sortBy === column;
  return (
    <th className="p-0" aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => onSort(column)} className={cn("flex w-full items-center gap-1 rounded-control p-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50", alignRight && "justify-end")}>
        {label} <SortIcon active={active} dir={sortDir} />
      </button>
    </th>
  );
}

export function TransaktionenPage() {
  const { t } = useTranslation(["transaktionen", "app", "kategorien"]);
  const queryClient = useQueryClient();
  const refreshNotifications = useRefreshNotifications();
  const selectedAccountId = useGlobalFilterStore((s) => s.selectedAccountId);
  const selectedPersonId = useGlobalFilterStore((s) => s.selectedPersonId);
  const dateDisplayFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const periodType = usePeriodStore((s) => s.scopes.transaktionen.type);
  const periodAnchorIso = usePeriodStore((s) => s.scopes.transaktionen.anchorIso);
  const { data: assets } = useAssets(false);
  const { data: categories } = useCategories();
  const { data: tags } = useTags();
  const { data: collections } = useCollections();
  const { data: sparzwecke } = useSparzwecke();

  function sparzweckLabel(sparzweckId: number | null): string | null {
    if (!sparzweckId) return null;
    return sparzwecke?.find((s) => s.id === sparzweckId)?.name ?? null;
  }
  const { visible: visibleColumns, toggle: toggleColumn } = useColumnVisibility();

  const { data: merchants } = useQuery({ queryKey: ["merchants", "all"], queryFn: listAllMerchants, enabled: visibleColumns.has("merchant") });
  const { data: contracts } = useContracts();

  const target = useNavigationStore((s) => s.target);
  const origin = useNavigationStore((s) => s.origin);
  const back = useNavigationStore((s) => s.back);
  const clearTarget = useNavigationStore((s) => s.clearTarget);
  const allTime = target !== null && !target.period;

  const [search, setSearch] = useState("");
  const [showDepot, setShowDepot] = useState(() => localStorage.getItem(SHOW_DEPOT_KEY) === "1");
  const [detailFilter, setDetailFilter] = useState<DetailFilterState>(EMPTY_DETAIL_FILTER);
  const [ownRange, setOwnRange] = useState<DateRange | null>(null);
  const accountAndPerson = useAccountAndPerson();
  const [filterModalOpen, setFilterModalOpen] = useState(false);

  const [sortBy, setSortBy] = useState<SortBy>("booking_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [limit, setLimit] = useState(200);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [drawerTx, setDrawerTx] = useState<TransactionWithTags | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aufraeumOpen, setAufraeumOpen] = useState(false);

  const period = getPeriodRange(periodType, new Date(`${periodAnchorIso}T00:00:00`));
  const shownRange = ownRange ?? (allTime ? null : period);
  const dateFrom = shownRange?.from;
  const dateTo = shownRange?.to;

  // Wer gezielt hierher springt oder das Verrechnungskonto öffnet, will auch die Depotbuchungen sehen.
  const depotOptional = target === null && assets?.find((a) => a.id === selectedAccountId)?.is_settlement !== 1;
  const depot = depotOptional && !showDepot ? "without" : "all";

  const filter: TransactionFilter = useMemo(
    () => ({
      depot,
      scope: target?.scope,
      assetId: selectedAccountId,
      personId: selectedPersonId,
      dateFrom,
      dateTo,
      search: search.trim() || undefined,
      categoryId: detailFilter.categoryId,
      tagId: detailFilter.tagId,
      sparzweckId: detailFilter.sparzweckId,
      amountMin: amountLimit(detailFilter.amountMin),
      amountMax: amountLimit(detailFilter.amountMax),
      contract: detailFilter.contract,
      transfer: detailFilter.transfer,
      saving: detailFilter.saving,
      reviewed: detailFilter.reviewed,
      excludedFromStats: detailFilter.excludedFromStats,
      uncategorized: detailFilter.uncategorized,
      sortBy,
      sortDir,
      limit,
    }),
    [
      depot,
      target,
      selectedAccountId,
      selectedPersonId,
      dateFrom,
      dateTo,
      search,
      detailFilter,
      sortBy,
      sortDir,
      limit,
    ],
  );

  const { data: transactions, isLoading } = useQuery({
    queryKey: ["transactions", filter],
    queryFn: () => listTransactions(filter),
  });
  const optionalColumns = useMemo(
    () => [...CORE_OPTIONAL_COLUMNS, ...buildDynamicOptionalColumns(transactions)],
    [transactions],
  );
  const { data: totals } = useQuery({
    queryKey: ["transactions-count", filter],
    queryFn: () => getTransactionTotals(filter),
  });
  const totalCount = totals?.count ?? 0;
  const { data: depotCount } = useQuery({
    queryKey: ["transactions-count", "depot", filter],
    queryFn: () => countTransactions({ ...filter, depot: "only" }),
    enabled: depotOptional,
  });
  const { data: uncategorizedCount } = useQuery({
    queryKey: ["uncategorized-count", selectedAccountId, selectedPersonId, dateFrom, dateTo],
    queryFn: () =>
      countTransactions({
        assetId: selectedAccountId,
        personId: selectedPersonId,
        dateFrom,
        dateTo,
        uncategorized: "only",
      }),
  });
  const { data: filteredBalance } = useQuery({
    queryKey: ["filtered-balance", selectedAccountId, selectedPersonId, assets?.length],
    queryFn: async () => {
      if (!assets) return null;
      let list = assets;
      if (selectedPersonId) list = list.filter((a) => a.owner_ids.includes(selectedPersonId));
      if (selectedAccountId) list = list.filter((a) => a.id === selectedAccountId);
      if (list.length === 0) return 0;
      const balances = await getCurrentBalances(list);
      return [...balances.values()].reduce((sum, v) => sum + v, 0);
    },
    enabled: !!assets,
  });
  const { data: historyEntries } = useQuery({
    queryKey: ["history-log"],
    queryFn: () => listHistory(50),
    enabled: historyOpen,
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ["transactions"] });
    void queryClient.invalidateQueries({ queryKey: ["transactions-count"] });
    void queryClient.invalidateQueries({ queryKey: ["uncategorized-count"] });
    void queryClient.invalidateQueries({ queryKey: ["filtered-balance"] });
  }

  /** Vorschläge zählt auch die Glocke. */
  function suggestionsChanged() {
    invalidate();
    void refreshNotifications();
  }

  function toggleSort(column: SortBy) {
    if (sortBy === column) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(column);
      setSortDir("asc");
    }
  }

  function categoryLabel(categoryId: number | null): string {
    if (!categoryId) return t("transaktionen:quickFilters.uncategorized");
    const cat = categories?.find((c) => c.id === categoryId);
    if (!cat) return "–";
    const parent = cat.parent_id ? categories?.find((c) => c.id === cat.parent_id) : null;
    return parent ? `${translateCategoryName(parent)} · ${translateCategoryName(cat)}` : translateCategoryName(cat);
  }

  function assetName(assetId: number): string {
    return assets?.find((a) => a.id === assetId)?.name ?? "–";
  }

  function tagNames(t: TransactionWithTags): string {
    return t.tag_ids
      .map((id) => tags?.find((tag) => tag.id === id)?.name)
      .filter(Boolean)
      .join(", ");
  }

  const isUncategorized = (tx: TransactionWithTags) => tx.category_id === null || categories?.find((c) => c.id === tx.category_id)?.is_system === 1;

  /** `money` schreibt die Beträge der Spalten „Ausgang“ und „Eingang“: auf dem Bildschirm verdeckbar, in der Datei als Zahl. */
  function columnValue(tx: TransactionWithTags, key: string, money: (cents: number) => string = formatEur): string {
    switch (key) {
      case "outflow":
      case "inflow": {
        const cents = splitAmount(tx.amount_cents, key);
        return cents === null ? "" : money(cents);
      }
      case "asset_name":
        return assets?.find((a) => a.id === tx.asset_id)?.name ?? "";
      case "purpose":
        return tx.purpose ?? "";
      case "merchant":
        return merchants?.find((m) => m.id === tx.merchant_id)?.display_name ?? "";
      case "contract":
        return contracts?.find((c) => c.id === tx.contract_id)?.name ?? "";
      case "value_date":
        return tx.value_date ?? tx.booking_date;
      case "tags":
        return tagNames(tx);
      case "external_id":
        return tx.external_id ?? "";
      default:
        return extraField(tx, key);
    }
  }

  async function changeKind(tx: TransactionWithTags, kind: TransactionKind) {
    await setTransactionKind([tx.id], kind, tx.sparzweck_id, t(KIND_TOAST[kind]));
    invalidate();
    if (kind === "normal") toast(t(KIND_TOAST[kind]));
    else offerToRemember(tx, kind);
  }

  async function confirmAllSuggestions() {
    const all = await listTransactions({ ...filter, limit: undefined });
    await applyBulkFieldUpdate(all.map((tx) => tx.id), { transfer_status: "confirmed" }, t("transaktionen:transferSuggestion.confirm"));
    suggestionsChanged();
    toast.success(t("transaktionen:transferSuggestion.confirmedAll", { count: all.length }));
    if (origin) back();
  }

  async function handleExportCsv() {
    // Alle Treffer, nicht nur die gerade geladenen Zeilen.
    const all = await listTransactions({ ...filter, limit: undefined });
    // Diese Spalten stehen immer in der Datei.
    const plain = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    const optionalCols = optionalColumns.filter((c) => visibleColumns.has(c.key) && !["asset_name", "purpose", "tags"].includes(c.key));
    const headers = [
      t("transaktionen:columns.date"),
      t("transaktionen:columns.account"),
      t("transaktionen:columns.counterparty"),
      t("transaktionen:columns.purpose"),
      t("transaktionen:columns.amount"),
      t("transaktionen:columns.category"),
      t("transaktionen:columns.tags"),
      "Flags",
      ...optionalCols.map((c) => columnLabel(t, c)),
    ];
    const rows = all.map((tx) => [
      tx.booking_date,
      assetName(tx.asset_id),
      tx.counterparty,
      tx.purpose ?? "",
      plain(tx.amount_cents),
      categoryLabel(tx.category_id),
      tagNames(tx),
      [tx.is_transfer ? t("transaktionen:status.transfer") : "", tx.is_saving ? t("transaktionen:status.saving") : "", !tx.is_reviewed ? t("transaktionen:quickFilters.unreviewed") : ""]
        .filter(Boolean)
        .join(", "),
      ...optionalCols.map((c) => columnValue(tx, c.key, plain)),
    ]);
    await saveCsv(`transaktionen_${dateFrom && dateTo ? `${dateFrom}_${dateTo}` : t("transaktionen:allTime")}`, toCsv(headers, rows));
  }

  const activeChips: { label: string; clear: () => void }[] = [];
  if (target) activeChips.push({ label: target.label, clear: clearTarget });
  for (const { title, items, selected, select } of accountAndPerson) {
    const name = items.find((item) => item.id === selected)?.name;
    if (name) activeChips.push({ label: `${title}: ${name}`, clear: () => select(null) });
  }
  if (detailFilter.categoryId) {
    activeChips.push({
      label: `${t("app:common.category")}: ${categoryLabel(detailFilter.categoryId)}`,
      clear: () => setDetailFilter((f) => ({ ...f, categoryId: null })),
    });
  }
  const tag = tags?.find((candidate) => candidate.id === detailFilter.tagId);
  if (tag) activeChips.push({ label: `${t("app:common.tags")}: ${tag.name}`, clear: () => setDetailFilter((f) => ({ ...f, tagId: null })) });
  const purpose = sparzweckLabel(detailFilter.sparzweckId);
  if (purpose) activeChips.push({ label: `${t("transaktionen:filter.savingsGoal")}: ${purpose}`, clear: () => setDetailFilter((f) => ({ ...f, sparzweckId: null })) });
  for (const key of TRISTATE_KEYS) {
    // Was ein Schnellfilter schon hervorhebt, braucht kein zweites Schild.
    if (detailFilter[key] === "all" || QUICK_FILTERS.some((quick) => quick.key === key && quick.value === detailFilter[key])) continue;
    activeChips.push({
      label: `${t(detailFilter[key] === "only" ? "app:common.only" : "app:common.without")}: ${t(`transaktionen:filter.flags.${key}`)}`,
      clear: () => setDetailFilter((f) => ({ ...f, [key]: "all" })),
    });
  }
  if (detailFilter.amountMin || detailFilter.amountMax) {
    activeChips.push({
      label: `${t("app:common.amount")} ${detailFilter.amountMin || "…"} – ${detailFilter.amountMax || "…"}`,
      clear: () => setDetailFilter((f) => ({ ...f, amountMin: "", amountMax: "" })),
    });
  }
  const filtered = search !== "" || activeChips.length > 0 || QUICK_FILTERS.some(({ key, value }) => detailFilter[key] === value);

  const allSelected = !!transactions && transactions.length > 0 && selectedIds.length === transactions.length;
  const visibleOptionalColumns = optionalColumns.filter((c) => visibleColumns.has(c.key));

  return (
    <div className="space-y-4 pb-20">
      {origin && (
        <Button variant="ghost" size="sm" className="-ml-2 text-brand" onClick={back} aria-label={t("app:common.backTo", { page: t(`app:nav.${origin}`) })}>
          <ChevronLeft className="mr-0.5 size-4" />
          {t(`app:nav.${origin}`)}
        </Button>
      )}
      <PageHeader
        title={target?.label ?? t("transaktionen:title")}
        details={[
          t("transaktionen:totalCount", { count: totalCount }),
          totalCount > 0 && `${t("transaktionen:sum")} ${formatEurSigned(totals?.sumCents ?? 0)}`,
          !target && filteredBalance !== null && filteredBalance !== undefined && `${t("transaktionen:columns.balance")} ${formatEur(filteredBalance)}`,
        ]}
      >
        <PeriodSwitcher
          scope="transaktionen"
          range={ownRange}
          onRangeChange={setOwnRange}
          // Ein Ausschnitt mit eigenen Tagen nennt sie schon in der Überschrift.
          fixedLabel={allTime ? t(target.scope.from ? "transaktionen:filter.period" : "transaktionen:allTime") : undefined}
        />
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder={t("transaktionen:search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-60"
        />
        <Button variant="ghost" size="sm" onClick={() => setFilterModalOpen(true)}>
          <Filter />
          {t("app:common.filter")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <Columns3 />
              {t("transaktionen:columnVisibility.title")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-[60vh] overflow-y-auto">
            {optionalColumns.map((column) => (
              <DropdownMenuCheckboxItem
                key={column.key}
                checked={visibleColumns.has(column.key)}
                onCheckedChange={() => toggleColumn(column.key)}
                onSelect={(e) => e.preventDefault()}
              >
                {columnLabel(t, column)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {!!uncategorizedCount && (
          <Button size="sm" variant="ghost" onClick={() => setAufraeumOpen(true)}>
            <Sparkles />
            {t("transaktionen:cleanUp", { count: uncategorizedCount })}
          </Button>
        )}
        {target?.scope.suggestedTransfers && totalCount > 0 && (
          <Button size="sm" variant="ghost" onClick={() => void confirmAllSuggestions().catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e)))}>
            <CheckCheck />
            {t("transaktionen:transferSuggestion.confirmAll")}
          </Button>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="secondary" onClick={() => setCreateOpen(true)}>
            <Plus />
            {t("transaktionen:newTransaction")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t("app:common.more")} title={t("app:common.more")}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void handleExportCsv().catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e)))}>
                <Download className="mr-2 size-4" />
                {t("app:common.export")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setHistoryOpen(true)}>
                <History className="mr-2 size-4" />
                {t("historyPanel.title")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {QUICK_FILTERS.map(({ key, value, label }) => {
          const active = detailFilter[key] === value;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => setDetailFilter((f) => ({ ...f, [key]: active ? "all" : value }))}
              className={cn("rounded-pill border px-3 py-1 text-xs", active ? "border-brand bg-brand text-on-brand" : "border-border text-subtle")}
            >
              {t(`transaktionen:quickFilters.${label}`)}
            </button>
          );
        })}
        <InfoTooltip text={t("transaktionen:quickFilters.info")} />
        {depotOptional && !!depotCount && (
          <label className="ml-1 flex cursor-pointer items-center gap-2 text-xs text-subtle hover:text-ink">
            <Checkbox
              checked={showDepot}
              onCheckedChange={(checked) => {
                setShowDepot(checked === true);
                localStorage.setItem(SHOW_DEPOT_KEY, checked === true ? "1" : "0");
              }}
            />
            {t("transaktionen:quickFilters.depot", { count: depotCount })}
          </label>
        )}
        {activeChips.map((chip) => (
          <span
            key={chip.label}
            className="flex items-center gap-1 rounded-pill border border-brand bg-brand/10 px-3 py-1 text-xs text-brand"
          >
            {chip.label}
            <button type="button" onClick={chip.clear} aria-label={t("transaktionen:filter.remove", { label: chip.label })}>
              <X className="size-3" />
            </button>
          </span>
        ))}
      </div>

      {isLoading && <p className="text-sm text-subtle">{t("app:common.loading")}</p>}

      {!isLoading && (!transactions || transactions.length === 0) && (
        <p className="text-sm text-subtle">
          {filtered ? t("app:common.none") : t("transaktionen:noResults")}
        </p>
      )}

      {!isLoading && transactions && transactions.length > 0 && (
        <div className="overflow-x-auto card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-subtle">
                <th className="sticky left-0 z-10 w-10 bg-surface p-2">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={(checked) =>
                      setSelectedIds(checked ? transactions.map((t) => t.id) : [])
                    }
                  />
                </th>
                <SortHeader column="booking_date" label={t("transaktionen:sort.date")} sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
                <SortHeader column="counterparty" label={t("transaktionen:sort.counterparty")} sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
                <SortHeader column="category_id" label={t("transaktionen:sort.category")} sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
                <SortHeader column="amount_cents" label={t("transaktionen:sort.amount")} sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} alignRight />
                {visibleOptionalColumns.map((c) => (
                  <th key={c.key} className={cn("whitespace-nowrap p-2", AMOUNT_COLUMNS.includes(c.key) && "text-right")}>
                    {columnLabel(t, c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => (
                <ContextMenu key={tx.id}>
                  <ContextMenuTrigger asChild>
                    <tr
                      key={tx.id}
                      className={cn(
                        "group border-b border-border transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50",
                        tx.is_deleted ? "opacity-50" : "",
                      )}
                      tabIndex={0}
                      onClick={() => setDrawerTx(tx)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key !== "Enter" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                        // Sonst träfe dasselbe Enter gleich noch den ersten Knopf der Buchungsdetails.
                        e.preventDefault();
                        if (e.key === "Enter") return setDrawerTx(tx);
                        const next = e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
                        if (next instanceof HTMLElement) next.focus();
                      }}
                    >
                      <td className="sticky left-0 z-10 bg-surface p-2" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selectedIds.includes(tx.id)}
                          onCheckedChange={(checked) =>
                            setSelectedIds((prev) =>
                              checked ? [...prev, tx.id] : prev.filter((id) => id !== tx.id),
                            )
                          }
                        />
                      </td>
                      <td className="p-2">{formatDate(tx.booking_date, dateDisplayFormat)}</td>
                      <td className="p-2">
                        <Payee tx={tx} />
                      </td>
                      <td className="p-2 text-subtle">
                        {(() => {
                          // Transfer-/Sparen-Status steuert die Darstellung der Kategorie-Zelle statt
                          // eines separaten Empfänger-Spalten-Badges (Bugfix-Runde 3, Punkt 3). Die
                          // technischen Felder is_transfer/transfer_pair_id/is_saving bleiben unverändert
                          // für Auswertungen bestehen, nur die Anzeige wird vereinheitlicht.
                          const sparLabel = sparzweckLabel(tx.sparzweck_id);
                          const label = tx.is_saving === 1 ? `${t("transaktionen:status.saving")}${sparLabel ? `: ${sparLabel}` : ""}` : categoryLabel(tx.category_id);
                          if (tx.is_transfer === 1 && tx.transfer_status === "suggested") {
                            return (
                              <TransferSuggestionPopover
                                transactionId={tx.id}
                                label={label}
                                onConfirm={() => void confirmTransferPair(tx.id).then(suggestionsChanged)}
                                onDismiss={() => void dismissTransferPair(tx.id).then(suggestionsChanged)}
                              />
                            );
                          }
                          if (tx.is_transfer === 1 && tx.transfer_status === "confirmed") {
                            return <Badge className="bg-positive/15 text-positive hover:bg-positive/15">{label}</Badge>;
                          }
                          return isUncategorized(tx) && tx.is_saving === 0 ? <span className="italic text-subtle/70">{label}</span> : label;
                        })()}
                      </td>
                      <td className="num p-2 text-right">{formatEur(tx.amount_cents)}</td>
                      {visibleOptionalColumns.map((c) => {
                        const val = c.key === "value_date" ? formatDate(tx.value_date ?? tx.booking_date, dateDisplayFormat) : columnValue(tx, c.key);
                        return (
                          <td key={c.key} className={cn("max-w-[200px] truncate whitespace-nowrap p-2 text-subtle", AMOUNT_COLUMNS.includes(c.key) && "num text-right")} title={val}>
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>{t("transaktionen:bulkActions.setCategory")}</ContextMenuSubTrigger>
                      <ContextMenuSubContent>
                        {(categories ?? [])
                          .filter((c) => c.parent_id === null)
                          .map((c) => (
                            <ContextMenuItem
                              key={c.id}
                              onClick={() =>
                                void applyBulkFieldUpdate(
                                  [tx.id],
                                  c.is_system === 1 ? { category_id: null, categorization_source: "none" } : { category_id: c.id, categorization_source: "manual" },
                                  t("transaktionen:bulkActions.toastCategoryAssigned"),
                                ).then(invalidate)
                              }
                            >
                              {translateCategoryName(c)}
                            </ContextMenuItem>
                          ))}
                      </ContextMenuSubContent>
                    </ContextMenuSub>
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>{t("transaktionen:bulkActions.addTag")}</ContextMenuSubTrigger>
                      <ContextMenuSubContent>
                        {tags?.map((tag) => (
                          <ContextMenuItem
                            key={tag.id}
                            onClick={() => void addTagToTransactions([tx.id], tag.id).then(invalidate)}
                          >
                            {tag.name}
                          </ContextMenuItem>
                        ))}
                      </ContextMenuSubContent>
                    </ContextMenuSub>
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>{t("transaktionen:kind.label")}</ContextMenuSubTrigger>
                      <ContextMenuSubContent>
                        {(["normal", "transfer", "saving"] as const).map((kind) => (
                          <ContextMenuItem key={kind} disabled={kindOf(tx) === kind} onClick={() => void changeKind(tx, kind)}>
                            {t(`transaktionen:kind.${kind}`)}
                          </ContextMenuItem>
                        ))}
                      </ContextMenuSubContent>
                    </ContextMenuSub>
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>{t("transaktionen:bulkActions.addToCollection")}</ContextMenuSubTrigger>
                      <ContextMenuSubContent>
                        {collections?.map((c) => (
                          <ContextMenuItem
                            key={c.id}
                            onClick={() => void addTransactionsToCollection(c.id, [tx.id]).then(invalidate)}
                          >
                            {c.name}
                          </ContextMenuItem>
                        ))}
                      </ContextMenuSubContent>
                    </ContextMenuSub>
                    <ContextMenuSeparator />
                    <ContextMenuItem onClick={() => void applyBulkFieldUpdate([tx.id], { exclude_from_stats: 1 }, t("transaktionen:bulkActions.toastRemovedFromStats")).then(invalidate)}>
                      {t("transaktionen:bulkActions.removeFromStatsButton")}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {transactions && totalCount && transactions.length < totalCount && (
        <Button variant="ghost" onClick={() => setLimit((l) => l + 200)}>
          {t("transaktionen:showMore", { count: 200 })}
        </Button>
      )}

      <BulkActionBar
        selectedIds={selectedIds}
        onClearSelection={() => setSelectedIds([])}
        onChanged={invalidate}
      />

      <TransactionDrawer transaction={drawerTx} onOpenChange={(o) => !o && setDrawerTx(null)} onSaved={invalidate} />
      <CreateTransactionModal
        open={createOpen}
        defaultAssetId={selectedAccountId}
        onOpenChange={setCreateOpen}
        onCreated={invalidate}
      />
      <DetailFilterModal
        open={filterModalOpen}
        initial={detailFilter}
        onOpenChange={setFilterModalOpen}
        onApply={setDetailFilter}
      />
      <AufraeumModus
        open={aufraeumOpen}
        dateFrom={dateFrom}
        dateTo={dateTo}
        assetId={selectedAccountId}
        personId={selectedPersonId}
        onOpenChange={setAufraeumOpen}
        onDone={invalidate}
      />

      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent className="w-[390px] overflow-y-auto sm:max-w-[390px]">
          <SheetHeader>
            <SheetTitle>{t("historyPanel.title")}</SheetTitle>
          </SheetHeader>
          <div className="mt-4 space-y-2">
            {(historyEntries ?? []).map((entry) => (
              <div key={entry.id} className="rounded-control border border-border p-2 text-xs">
                <div className="text-ink">{entry.description}</div>
                <div className="mt-0.5 text-subtle">{entry.created_at}</div>
                {entry.is_undoable === 1 && UNDOABLE_ACTION_TYPES.has(entry.action_type) && (
                  <button
                    type="button"
                    className="mt-1 text-brand underline"
                    onClick={() => {
                      void (async () => {
                        const payload = JSON.parse(entry.payload_json);
                        if (entry.action_type === "bulk_field_update") {
                          await undoBulkFieldUpdate(payload);
                          invalidate();
                        } else if (entry.action_type === "bulk_join_add") {
                          await undoBulkJoinAdd(payload);
                          invalidate();
                        } else if (entry.action_type === "rule_reorder") {
                          await reorderRules(payload.previousOrder);
                        } else if (entry.action_type === "soft_delete") {
                          await undoSoftDelete(payload);
                          void queryClient.invalidateQueries({ queryKey: [payload.table] });
                        }
                        void queryClient.invalidateQueries({ queryKey: ["history-log"] });
                        toast.success(t("historyPanel.undone"));
                      })();
                    }}
                  >
                    {t("historyPanel.undo")}
                  </button>
                )}
              </div>
            ))}
            {(!historyEntries || historyEntries.length === 0) && (
              <p className="text-sm text-subtle">{t("historyPanel.empty")}</p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
