import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, MessagesSquare, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Segmented } from "@/components/ui/segmented";
import { listDepotTransactions } from "@/db/repositories/depotTransactions";
import { getSetting } from "@/db/repositories/settings";
import { loadPortfolioReport } from "@/db/repositories/portfolio";
import { BrokerImportDialog } from "@/features/sync/BrokerImportDialog";
import { useAssets } from "@/hooks/useAssets";
import { useTimeText } from "@/hooks/useTimeText";
import { formatDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { PORTFOLIO_PERIODS, type PortfolioPeriod } from "@/lib/portfolio/report";
import { useQuoteProgress } from "@/hooks/useQuoteProgress";
import { getQuoteSettings, refreshPrices } from "@/lib/quotes";
import { cn } from "@/lib/utils";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";
import { AiExportDialog } from "./components/AiExportDialog";
import { DepotPositionModal } from "./components/DepotPositionModal";
import { MissingPrices } from "./components/MissingPrices";
import { MissingSplits } from "./components/MissingSplits";
import { QuoteConsent } from "./components/QuoteConsent";
import { SecurityDialog } from "./components/SecurityDialog";
import type { SecurityValue } from "./components/SecurityFields";
import { TransactionDialog } from "./components/TransactionDialog";
import { AnalysisTab } from "./tabs/AnalysisTab";
import { CompareTab } from "./tabs/CompareTab";
import { BookingsTab } from "./tabs/BookingsTab";
import { OverviewTab } from "./tabs/OverviewTab";
import { PlanningTab } from "./tabs/PlanningTab";
import { useCompare } from "./useCompare";

const TABS = ["overview", "analysis", "compare", "bookings", "planning"] as const;
type Tab = (typeof TABS)[number];

export function DepotPage() {
  const { t } = useTranslation(["depot", "app"]);
  const queryClient = useQueryClient();
  const openAddAccount = useUiStore((s) => s.openAddAccount);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const selectedAccountId = useGlobalFilterStore((s) => s.selectedAccountId);
  const selectedPersonId = useGlobalFilterStore((s) => s.selectedPersonId);
  const describeTime = useTimeText();
  const { data: assets, isLoading } = useAssets(true);

  const [tab, setTab] = useState<Tab>("overview");
  const [period, setPeriod] = useState<PortfolioPeriod>("1y");
  const [dialog, setDialog] = useState<"transaction" | "position" | "file" | "ai" | null>(null);
  const [selectedIsin, setSelectedIsin] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const depots = useMemo(() => {
    const all = (assets ?? []).filter((a) => a.account_type === "depot" && !a.is_archived);
    const byPerson = selectedPersonId ? all.filter((a) => a.owner_ids.includes(selectedPersonId)) : all;
    // Ist oben ein Girokonto gewählt, bleibt die Seite bei allen Depots statt leer zu sein.
    return byPerson.some((a) => a.id === selectedAccountId) ? byPerson.filter((a) => a.id === selectedAccountId) : byPerson;
  }, [assets, selectedAccountId, selectedPersonId]);
  const depotIds = depots.map((d) => d.id);

  const { data: report } = useQuery({
    queryKey: ["portfolio-report", depotIds, period],
    queryFn: () => loadPortfolioReport(depotIds, period),
    enabled: depotIds.length > 0,
    placeholderData: (previous) => previous,
  });
  const { data: history } = useQuery({
    queryKey: ["portfolio-report", depotIds, "max"],
    queryFn: () => loadPortfolioReport(depotIds, "max"),
    enabled: depotIds.length > 0 && (tab === "analysis" || tab === "compare"),
  });
  const { data: transactions } = useQuery({
    queryKey: ["depot-transactions", depotIds],
    queryFn: async () => (await listDepotTransactions()).filter((tx) => depotIds.includes(tx.asset_id)),
    enabled: depotIds.length > 0,
  });
  const { data: quotes } = useQuery({ queryKey: ["quote-settings"], queryFn: getQuoteSettings });
  const { data: lastRefresh } = useQuery({ queryKey: ["setting", "quotes_last_refresh"], queryFn: () => getSetting("quotes_last_refresh") });
  const progress = useQuoteProgress();
  const { compare, change: changeCompare, add: addToCompare } = useCompare();

  function openCompare(security: SecurityValue) {
    addToCompare(security);
    setSelectedIsin(null);
    setTab("compare");
  }

  /** Zur Auswahl in Dialogen: aktueller Bestand und alles, was schon einmal gehandelt wurde. */
  const securities = useMemo<SecurityValue[]>(() => {
    const byIsin = new Map<string, SecurityValue>();
    for (const tx of transactions ?? []) if (tx.isin) byIsin.set(tx.isin, { isin: tx.isin, name: tx.name || tx.isin });
    for (const p of report?.positions ?? []) byIsin.set(p.isin, { isin: p.isin, name: p.name });
    return [...byIsin.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [transactions, report]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const result = await refreshPrices(true);
      await queryClient.invalidateQueries();
      if (result.resumeAt) toast.info(t("prices.throttled", { when: describeTime(new Date(result.resumeAt).toISOString()) }));
      else if (result.failed.length > 0) {
        toast.warning(t("prices.failed", { count: result.failed.length, names: result.failed.map((f) => f.name).join(", ") }), {
          description: result.failed[0].reason === "unavailable" ? result.failed[0].detail : t("prices.failedHint"),
        });
      } else toast.success(t("prices.updated"));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setRefreshing(false);
    }
  }

  const showGuides = () => {
    setDialog(null);
    openAddAccount();
  };
  const accountDialog = dialog === "file" && <BrokerImportDialog onShowGuides={showGuides} onClose={() => setDialog(null)} />;

  if (isLoading) return <p className="text-sm text-subtle">{t("app:common.loading")}</p>;

  if (depots.length === 0) {
    return (
      <EmptyState title={t("page.noDepot")} description={t("page.noDepotDescription")}>
        <Button onClick={() => openAddAccount()}>
          <Plus />
          {t("page.addDepot")}
        </Button>
        {accountDialog}
      </EmptyState>
    );
  }
  if (!report) return <p className="text-sm text-subtle">{t("app:common.loading")}</p>;

  const quoteStatus =
    progress.total > 0
      ? t("prices.progress", { done: progress.done, total: progress.total })
      : progress.open > 0
        ? t("prices.paused", { count: progress.open, when: describeTime(new Date(progress.resumeAt).toISOString()) })
        : lastRefresh && t("page.refreshed", { when: describeTime(lastRefresh) });
  const selected = report.positions.find((p) => p.isin === selectedIsin) ?? null;
  const isEmpty = report.positions.length === 0 && !report.hasTransactions;
  const addMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={isEmpty ? "default" : "secondary"}>
          <Plus />
          {t("page.add")}
          <ChevronDown className="ml-1.5 size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setDialog("file")}>{t("page.addFile")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setDialog("transaction")}>{t("page.addTransaction")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setDialog("position")}>{t("page.addPosition")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openAddAccount()}>{t("page.addDepot")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const dialogs = (
    <>
      {accountDialog}
      {dialog === "ai" && <AiExportDialog depotIds={depotIds} onClose={() => setDialog(null)} />}
      {dialog === "transaction" && <TransactionDialog depots={depots} securities={securities} onClose={() => setDialog(null)} />}
      <DepotPositionModal
        open={dialog === "position"}
        assetId={depots[0].id}
        onOpenChange={(open) => !open && setDialog(null)}
        onSaved={() => {
          setDialog(null);
          void queryClient.invalidateQueries();
        }}
      />
      {selected && <SecurityDialog position={selected} depots={depots} securities={securities} onCompare={openCompare} onClose={() => setSelectedIsin(null)} />}
    </>
  );

  if (isEmpty) {
    return (
      <EmptyState title={t("page.empty")} description={t("page.emptyDescription")}>
        {addMenu}
        {dialogs}
      </EmptyState>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t("page.title")} details={[
          report.priceDate ? t("page.priceDate", { date: formatDate(report.priceDate, dateFormat) }) : t("page.noPrices"),
          quotes?.enabled && quoteStatus,
        ]}>
          {quotes?.enabled && quotes.providerId !== "manual" && (
            <Button variant="ghost" size="icon" disabled={refreshing} aria-label={t("refreshPrices")} title={t("refreshPrices")} onClick={() => void handleRefresh()}>
              <RefreshCw className={cn("size-4", (refreshing || progress.total > 0) && "animate-spin")} />
            </Button>
          )}
          <Button variant="ghost" onClick={() => setDialog("ai")}>
            <MessagesSquare />
            {t("ai.button")}
          </Button>
          {addMenu}
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label={t("page.tabs")} value={tab} options={TABS.map((key) => ({ value: key, label: t(`tabs.${key}`) }))} onChange={setTab} />
        {(tab === "overview" || tab === "analysis") && (
          <Segmented label={t("page.period")} value={period} options={PORTFOLIO_PERIODS.map((p) => ({ value: p, label: t(`periods.${p}`) }))} onChange={setPeriod} />
        )}
      </div>

      {quotes && !quotes.enabled && <QuoteConsent onEnabled={() => void handleRefresh()} />}
      {quotes?.enabled && !refreshing && tab === "overview" && <MissingPrices positions={report.positions} settings={quotes} onLoad={handleRefresh} onSelect={setSelectedIsin} />}

      {tab === "overview" && <MissingSplits depotIds={depotIds} />}
      {tab === "overview" && <OverviewTab report={report} securities={securities} onSelect={setSelectedIsin} />}
      {tab === "analysis" && history && <AnalysisTab report={report} history={history} />}
      {tab === "compare" && <CompareTab compare={compare} onChange={changeCompare} onAdd={addToCompare} securities={securities} history={history} />}
      {tab === "bookings" && <BookingsTab transactions={transactions ?? []} depots={depots} securities={securities} />}
      {tab === "planning" && <PlanningTab report={report} depots={depots} securities={securities} onCompare={openCompare} />}
      {dialogs}
    </div>
  );
}

function EmptyState({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <div>
        <h1 className="page-title">{title}</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-subtle">{description}</p>
      </div>
      {children}
    </div>
  );
}
