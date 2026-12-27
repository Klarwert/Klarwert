import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { BankConnectionWithAccounts } from "@/db/repositories/bankConnections";
import { useLastSyncText } from "@/features/sync/ConnectionList";
import { showApprovalNotice } from "@/features/sync/approvalNotice";
import { disconnectBank } from "@/features/sync/disconnectBank";
import { useBankConnections, useSyncActions } from "@/features/sync/useSync";
import { formatDate } from "@/lib/dates";
import { getQuoteSettings, saveQuoteSettings } from "@/lib/quotes";
import { disconnectEverything, getServices } from "@/lib/security";
import { setUpdateSearch } from "@/lib/updater";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSecurityReport } from "./SecurityStatus";

/** Alles, womit Thesarium über das Internet spricht: was es darf, seit wann, wie lange noch, und wie man es abschaltet. */
export function ExternalConnections() {
  const { t } = useTranslation(["schutz", "sync"]);
  const { data: banks } = useBankConnections();
  const { data: services } = useQuery({ queryKey: ["external-services"], queryFn: getServices });
  const { showError } = useSyncActions();
  const queryClient = useQueryClient();
  const openSettings = useNavigationStore((s) => s.openSettings);
  const [removing, setRemoving] = useState<BankConnectionWithAccounts | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!banks || !services) return null;
  const nothing = banks.length === 0 && !services.quotes && !services.updates;

  async function attempt(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      showError(e);
    }
    // Datenbank und Sicherungen hat das nicht verändert, sie noch einmal ganz zu lesen wäre umsonst.
    await queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== "security-report" });
    setBusy(false);
  }

  return (
    <SettingsGroup title={t("connections.title")} description={t(nothing ? "connections.none" : "connections.text")}>
      {banks.map((bank) => (
        <BankRow key={bank.id} bank={bank} busy={busy} onDisconnect={() => setRemoving(bank)} />
      ))}
      <SettingsRow label={t("connections.quotes")} htmlFor="external-quotes" hint={t(`connections.quotesHint.${services.quotes ?? "off"}`)}>
        {/* Vor dem ersten Einschalten steht dort, wer was erfährt. */}
        <Switch
          id="external-quotes"
          checked={services.quotes !== null}
          disabled={busy}
          onCheckedChange={(on) => (on ? openSettings("banken") : void attempt(async () => saveQuoteSettings({ ...(await getQuoteSettings()), enabled: false })))}
        />
      </SettingsRow>
      <SettingsRow label={t("connections.updates")} htmlFor="external-updates" hint={t("connections.updatesHint")}>
        <Switch id="external-updates" checked={services.updates} disabled={busy} onCheckedChange={(on) => void attempt(() => setUpdateSearch(on))} />
      </SettingsRow>
      {!nothing && (
        <SettingsRow label={t("connections.all")} hint={t("connections.allHint")}>
          <Button variant="outline" className="text-negative" disabled={busy} onClick={() => setConfirmAll(true)}>
            {t("connections.allButton")}
          </Button>
        </SettingsRow>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("sync:list.disconnectTitle", { name: removing?.name ?? "" })}
        description={t("sync:list.disconnectDescription")}
        confirmLabel={t("sync:list.disconnectConfirm")}
        cancelLabel={t("cancel")}
        onConfirm={() => removing && void attempt(() => disconnectBank(removing))}
      />
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title={t("connections.allTitle")}
        description={t("connections.allText")}
        confirmLabel={t("connections.allButton")}
        cancelLabel={t("cancel")}
        onConfirm={() =>
          void attempt(async () => {
            const stillGranted = await disconnectEverything();
            if (stillGranted.length > 0) showApprovalNotice(stillGranted);
            else toast.success(t("connections.allDone"));
          })
        }
      />
    </SettingsGroup>
  );
}

function BankRow({ bank, busy, onDisconnect }: { bank: BankConnectionWithAccounts; busy: boolean; onDisconnect: () => void }) {
  const { t } = useTranslation(["schutz", "sync"]);
  const format = useSettingsStore((s) => s.dateDisplayFormat);
  const lastSyncText = useLastSyncText();
  const { data: report } = useSecurityReport();
  const facts = [
    t(`connections.via.${bank.provider}`),
    t("connections.readOnly"),
    t("sync:list.accounts", { count: bank.accounts.filter((a) => a.asset_id !== null).length }),
    t("connections.lastSync", { when: lastSyncText(bank.last_sync_at) }),
    bank.status === "expired" ? t("connections.expired") : bank.valid_until && t("connections.validUntil", { date: formatDate(bank.valid_until.slice(0, 10), format) }),
  ].filter(Boolean);
  const program = bank.provider === "scalable" && report?.scalable ? `\n\n${t("connections.program", { path: report.scalable })}` : "";
  return (
    <SettingsRow label={bank.name} hint={facts.join(" · ")} info={t(`connections.info.${bank.provider}`) + program}>
      <Button variant="ghost" disabled={busy} aria-label={t("sync:list.disconnect", { name: bank.name })} onClick={onDisconnect}>
        {t("sync:list.disconnectConfirm")}
      </Button>
    </SettingsRow>
  );
}
