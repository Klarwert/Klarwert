import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { AssetListRow } from "@/features/vermoegen/components/AssetListRow";
import { CreateAssetModal } from "@/features/vermoegen/components/CreateAssetModal";
import { EditAssetModal } from "@/features/vermoegen/components/EditAssetModal";
import { UpdateValueModal } from "@/features/vermoegen/components/UpdateValueModal";
import { BalanceCard } from "@/features/vermoegen/components/BalanceCard";
import { ImportWizard } from "@/features/import/ImportWizard";
import { useAssets } from "@/hooks/useAssets";
import { usePersons } from "@/hooks/usePersons";
import { useSettingsStore } from "@/stores/settingsStore";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useNavigationStore } from "@/stores/navigationStore";
import { useUiStore } from "@/stores/uiStore";
import {
  countAssetTransactions,
  deleteAsset,
  type AssetWithOwners,
} from "@/db/repositories/assets";
import {
  getAccountSparkline,
  getAssetIdsWithAnchor,
  getCurrentBalances,
} from "@/db/repositories/networth";
import { addHistoryEntry } from "@/db/repositories/historyLog";
import type { AccountType } from "@/db/types";
import { formatEur } from "@/lib/money";
import { groupAccounts } from "@/lib/portfolio/allocation";
import { todayIso, timestampToIsoDate } from "@/lib/dates";
import { toast } from "sonner";

export function VermoegenPage() {
  const { t } = useTranslation(["vermoegen", "app"]);
  const queryClient = useQueryClient();
  const { data: assets, isLoading } = useAssets(true);
  const { data: persons } = usePersons();
  const importReminderDays = useSettingsStore((s) => s.importReminderDays);
  const selectedAccountId = useGlobalFilterStore((s) => s.selectedAccountId);
  const selectedPersonId = useGlobalFilterStore((s) => s.selectedPersonId);
  const setSelectedAccountId = useGlobalFilterStore((s) => s.setSelectedAccountId);
  const navigate = useNavigationStore((s) => s.navigate);
  const openTransactions = useNavigationStore((s) => s.openTransactions);

  const pendingOpenCreateAsset = useUiStore((s) => s.pendingOpenCreateAsset);
  const pendingAssetPrefill = useUiStore((s) => s.pendingAssetPrefill);
  const consumeOpenCreateAssetRequest = useUiStore((s) => s.consumeOpenCreateAssetRequest);

  const openAddAccount = useUiStore((s) => s.openAddAccount);
  const [createOpen, setCreateOpen] = useState(false);
  const [editAsset, setEditAsset] = useState<AssetWithOwners | null>(null);
  const [valueAsset, setValueAsset] = useState<AssetWithOwners | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ asset: AssetWithOwners; count: number } | null>(
    null,
  );
  const [importAssetId, setImportAssetId] = useState<number | null>(null);
  const [editImportFormatAssetId, setEditImportFormatAssetId] = useState<number | null>(null);

  const [createAssetPrefill, setCreateAssetPrefill] = useState<typeof pendingAssetPrefill>(null);

  useEffect(() => {
    if (pendingOpenCreateAsset) {
      setCreateAssetPrefill(pendingAssetPrefill);
      setCreateOpen(true);
      consumeOpenCreateAssetRequest();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingOpenCreateAsset, consumeOpenCreateAssetRequest]);

  /** Nach dem Anlegen von Hand: Kontoauszug importieren, beim Depot weiter zur Depot-Seite. */
  function handleCreated(id: number, accountType: AccountType | null) {
    invalidateAll();
    if (accountType === "depot") navigate("depot");
    else if (accountType !== null) setImportAssetId(id);
  }

  // Globalfilter (2.2): Personen-Filter reduziert Liste+Summe, Konto-Filter macht die Seite
  // zur Detailansicht genau dieses einen Kontos.
  const filteredAssets = useMemo(() => {
    if (!assets) return [];
    let list = assets;
    if (selectedPersonId) list = list.filter((a) => a.owner_ids.includes(selectedPersonId));
    if (selectedAccountId) list = list.filter((a) => a.id === selectedAccountId);
    return list;
  }, [assets, selectedPersonId, selectedAccountId]);

  const assetIds = useMemo(() => filteredAssets.map((a) => a.id), [filteredAssets]);

  const { data: balances } = useQuery({
    queryKey: ["asset-balances", assetIds],
    queryFn: () => getCurrentBalances(filteredAssets),
    enabled: filteredAssets.length > 0,
  });

  const { data: anchorIds } = useQuery({
    queryKey: ["asset-anchors", assetIds],
    queryFn: getAssetIdsWithAnchor,
    enabled: filteredAssets.length > 0,
  });

  const { data: sparklines } = useQuery({
    queryKey: ["asset-sparklines", assetIds],
    queryFn: async () => {
      const accountIds = filteredAssets.filter((a) => a.kind === "account").map((a) => a.id);
      const entries = await Promise.all(
        accountIds.map(async (id) => [id, await getAccountSparkline(id)] as const),
      );
      return Object.fromEntries(entries);
    },
    enabled: filteredAssets.length > 0,
  });

  function invalidateAll() {
    void queryClient.invalidateQueries({ queryKey: ["assets"] });
    void queryClient.invalidateQueries({ queryKey: ["asset-balances"] });
    void queryClient.invalidateQueries({ queryKey: ["asset-anchors"] });
    void queryClient.invalidateQueries({ queryKey: ["net-worth-series"] });
    void queryClient.invalidateQueries({ queryKey: ["asset-sparklines"] });
  }

  async function handleDeleteClick(asset: AssetWithOwners) {
    const count = await countAssetTransactions(asset.id);
    setDeleteTarget({ asset, count });
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    const { asset, count } = deleteTarget;
    await deleteAsset(asset.id);
    await addHistoryEntry({
      action_type: "asset_delete",
      description: t("deletedAccount", { name: asset.name, count }),
      payload: { assetId: asset.id },
    });
    toast.success(t("deleted", { name: asset.name }), {
      description: t("transactionsAffected", { count }),
    });
    invalidateAll();
  }

  const importDialog = importAssetId !== null && (
    <ImportWizard
      assetId={importAssetId}
      onCompleted={invalidateAll}
      onShowGuides={() => {
        setImportAssetId(null);
        openAddAccount();
      }}
      onClose={() => setImportAssetId(null)}
    />
  );

  const groups = useMemo(() => (balances ? groupAccounts(filteredAssets, balances) : []), [balances, filteredAssets]);

  const staleAssetIds = useMemo(() => {
    if (importReminderDays <= 0) return new Set<number>();
    const today = todayIso();
    const set = new Set<number>();
    for (const a of filteredAssets) {
      if (a.kind !== "account" || !a.last_import_at) continue;
      const daysSince =
        (new Date(today).getTime() - new Date(timestampToIsoDate(a.last_import_at)).getTime()) /
        (1000 * 60 * 60 * 24);
      if (daysSince > importReminderDays) set.add(a.id);
    }
    return set;
  }, [filteredAssets, importReminderDays]);

  if (isLoading) {
    return <p className="text-sm text-subtle">{t("app:common.loading")}</p>;
  }

  if (!assets || assets.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <div>
          <h1 className="page-title">{t("noAccounts")}</h1>
          <p className="mt-1 text-sm text-subtle">
            {t("noAccountsDesc")}
          </p>
        </div>
        <Button onClick={() => openAddAccount()}>
          <Plus />
          {t("addAsset")}
        </Button>
        <CreateAssetModal
          open={createOpen}
          onOpenChange={setCreateOpen}
          initial={createAssetPrefill ?? undefined}
          onCreated={handleCreated}
        />
        {importDialog}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} details={[t("assetCount", { count: filteredAssets.length })]}>
          <Button variant="secondary" onClick={() => openAddAccount()}>
            <Plus />
            {t("addAsset")}
          </Button>
      </PageHeader>

      {groups.length > 0 && <BalanceCard groups={groups} />}

      {groups.map(({ group, assets: members, cents }) => (
        <section key={group} className="space-y-2">
          <div className="flex items-baseline justify-between gap-4 px-1 pr-5">
            <h2 className="text-[15px] font-semibold text-ink">{t(`accountGroups.${group}`)}</h2>
            {members.length > 1 && <span className="num text-sm text-subtle">{formatEur(cents)}</span>}
          </div>
          <div className="card p-2">
            {members.map((asset) => {
              const balanceCents = balances?.get(asset.id) ?? 0;
              const isDepot = asset.account_type === "depot";
              // Ein Depot hat keinen manuell bestätigten Kontostand - der Wert ergibt sich live aus
              // depot_positions × Kurs (siehe depotValueAt() in networth.ts), ein "Abweichung vom
              // bestätigten Saldo"-Hinweis wäre hier bei jeder Kursbewegung irreführend.
              const mismatch =
                asset.kind === "account" &&
                !isDepot &&
                asset.last_confirmed_balance_cents !== null &&
                asset.last_confirmed_balance_cents !== undefined &&
                Math.abs(balanceCents - asset.last_confirmed_balance_cents) >= 1;
              return (
                <div key={asset.id}>
                  <AssetListRow
                    asset={asset}
                    balanceCents={balanceCents}
                    sparklineValues={isDepot ? [] : (sparklines?.[asset.id] ?? [])}
                    persons={persons ?? []}
                    isStale={staleAssetIds.has(asset.id)}
                    hasAnchor={asset.kind === "valuable" || isDepot || mismatch || (anchorIds?.has(asset.id) ?? false)}
                    onRowClick={asset.kind === "account" ? () => {
                      if (!isDepot) return openTransactions({ label: asset.name, scope: { accountId: asset.id }, period: { type: "month", anchorIso: todayIso() } });
                      setSelectedAccountId(asset.id);
                      navigate("depot");
                    } : undefined}
                    onEdit={() => setEditAsset(asset)}
                    onDelete={() => void handleDeleteClick(asset)}
                    onUpdateValue={() => setValueAsset(asset)}
                    onNewImport={() => setImportAssetId(asset.id)}
                    onEditImportFormat={() => setEditImportFormatAssetId(asset.id)}
                  />
                  {mismatch && (
                    <div className="mx-3 mb-2 rounded-control bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning">
                      {t("balanceMismatch", {
                        calculated: formatEur(balanceCents),
                        confirmed: formatEur(asset.last_confirmed_balance_cents!),
                        diff: formatEur(asset.last_confirmed_balance_cents! - balanceCents),
                      })}{" "}
                      <button
                        type="button"
                        className="font-medium underline"
                        onClick={() => setValueAsset(asset)}
                      >
                        {t("updateNow")}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {filteredAssets.length === 0 && <p className="card p-5 text-sm text-subtle">{t("noAccountsFilter")}</p>}

      <CreateAssetModal
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) setCreateAssetPrefill(null);
        }}
        initial={createAssetPrefill ?? undefined}
        onCreated={handleCreated}
      />
      {importDialog}
      {editImportFormatAssetId !== null && (
        <ImportWizard assetId={editImportFormatAssetId} editFormatOnly onCompleted={invalidateAll} onClose={() => setEditImportFormatAssetId(null)} />
      )}
      <EditAssetModal
        asset={editAsset}
        onOpenChange={(open) => !open && setEditAsset(null)}
        onSaved={invalidateAll}
      />
      <UpdateValueModal
        asset={valueAsset}
        onOpenChange={(open) => !open && setValueAsset(null)}
        onSaved={invalidateAll}
      />
      {deleteTarget && (
        <ConfirmDialog
          open={!!deleteTarget}
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title={`"${deleteTarget.asset.name}" ${t("app:common.delete")}?`}
          description={t("transactionsAffected", { count: deleteTarget.count })}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void handleConfirmDelete()}
        />
      )}
    </div>
  );
}
