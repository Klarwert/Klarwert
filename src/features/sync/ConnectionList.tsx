import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, Unplug } from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import type { BankConnectionWithAccounts } from "@/db/repositories/bankConnections";
import { formatDate, todayIso } from "@/lib/dates";
import { daysBetween } from "@/lib/portfolio/performance";
import { disconnect } from "@/lib/sync/connect";
import { resetOpenTans } from "@/lib/sync/providers/comdirect";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { ConnectDialog, type ConnectTarget } from "./ConnectDialog";
import { parseLastError, useBankConnections, useSyncActions, useSyncErrorText } from "./useSync";

const EXPIRY_NOTICE_DAYS = 14;

export function daysUntilExpiry(connection: BankConnectionWithAccounts): number | null {
  return connection.valid_until ? daysBetween(todayIso(), connection.valid_until.slice(0, 10)) : null;
}

/** Braucht die Verbindung etwas vom Nutzer? */
export function needsAttention(connection: BankConnectionWithAccounts): boolean {
  const days = daysUntilExpiry(connection);
  return connection.status !== "active" || (days !== null && days <= EXPIRY_NOTICE_DAYS);
}

export function useLastSyncText() {
  const { t } = useTranslation("sync");
  const format = useSettingsStore((s) => s.dateDisplayFormat);
  return (iso: string | null) => {
    if (!iso) return t("list.never");
    const date = new Date(iso);
    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const isToday = date.toDateString() === new Date().toDateString();
    return isToday ? t("list.today", { time }) : t("list.onDate", { date: formatDate(iso.slice(0, 10), format), time });
  };
}

export function ConnectionList() {
  const { t } = useTranslation(["sync", "app"]);
  const { data: connections } = useBankConnections();
  const running = useSyncStore((s) => s.running);
  const { sync, reload, showError } = useSyncActions();
  const errorText = useSyncErrorText();
  const lastSyncText = useLastSyncText();
  const [renew, setRenew] = useState<ConnectTarget | null>(null);
  const [removing, setRemoving] = useState<BankConnectionWithAccounts | null>(null);

  if (!connections || connections.length === 0) return <p className="text-sm text-subtle">{t("list.empty")}</p>;

  function openRenew(connection: BankConnectionWithAccounts) {
    const config = JSON.parse(connection.config_json) as { bank?: string };
    setRenew({ provider: connection.provider, bankName: config.bank ?? null, connectionId: connection.id });
  }

  async function handleDisconnect() {
    if (!removing) return;
    try {
      await disconnect(removing.id);
    } catch (e) {
      showError(e);
    }
    await reload();
  }

  return (
    <ul className="divide-y divide-border/60">
      {connections.map((connection) => {
        const isRunning = running.includes(connection.id);
        const error = connection.status === "active" ? null : parseLastError(connection.last_error);
        const days = daysUntilExpiry(connection);
        const canRenew = connection.status === "expired" || (days !== null && days <= EXPIRY_NOTICE_DAYS);
        const accounts = connection.accounts.filter((a) => a.asset_id !== null).length;
        return (
          <li key={connection.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-center gap-3">
              <span className={cn("size-2 shrink-0 rounded-full", needsAttention(connection) ? "bg-negative" : "bg-positive")} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{connection.name}</p>
                <p className="text-xs text-subtle">
                  {t("list.accounts", { count: accounts })} · {isRunning ? t("list.running") : lastSyncText(connection.last_sync_at)}
                </p>
              </div>
              {canRenew ? (
                <Button size="sm" onClick={() => openRenew(connection)}>
                  {t("list.renew")}
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={isRunning}
                  aria-label={t("list.sync", { name: connection.name })}
                  title={t("list.sync", { name: connection.name })}
                  onClick={() => void sync([connection])}
                >
                  <RefreshCw className={cn("size-4", isRunning && "animate-spin")} />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                disabled={isRunning}
                aria-label={t("list.disconnect", { name: connection.name })}
                title={t("list.disconnect", { name: connection.name })}
                onClick={() => setRemoving(connection)}
              >
                <Unplug className="size-4" />
              </Button>
            </div>
            {error && (
              <div className="ml-5 mt-2 rounded-control bg-negative/10 px-3 py-2 text-xs text-ink">
                <p>{errorText(error.code)}</p>
                {error.detail && <p className="mt-1 break-words text-subtle">{error.detail}</p>}
                {error.code === "tan_locked" && (
                  <button type="button" className="mt-1 underline" onClick={() => void resetOpenTans().then(() => sync([connection]))}>
                    {t("comdirect.unlock")}
                  </button>
                )}
              </div>
            )}
            {!error && days !== null && days <= EXPIRY_NOTICE_DAYS && (
              <p className="ml-5 mt-1 text-xs text-negative">{t("list.expires", { count: Math.max(0, days) })}</p>
            )}
          </li>
        );
      })}
      {renew && <ConnectDialog target={renew} onClose={() => setRenew(null)} />}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("list.disconnectTitle", { name: removing?.name ?? "" })}
        description={t("list.disconnectDescription")}
        confirmLabel={t("list.disconnectConfirm")}
        cancelLabel={t("app:common.cancel")}
        variant="destructive"
        onConfirm={() => void handleDisconnect()}
      />
    </ul>
  );
}
