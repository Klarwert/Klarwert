import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { setBankConnectionStatus } from "@/db/repositories/bankConnections";
import { WatchSetting } from "@/features/import/ImportDialog";
import { PasswordDialog } from "@/features/schutz/PasswordDialog";
import { deleteVault } from "@/lib/sync/vault";
import { useProtectionStore } from "@/stores/protectionStore";
import { useUiStore } from "@/stores/uiStore";
import { ConnectionList } from "./ConnectionList";
import { ScheduleSetting } from "./ScheduleSetting";
import { useBankConnections, useSyncActions } from "./useSync";

/** Bankverbindungen in den Einstellungen: Stand, Trennen, Automatik, Importordner. */
export function ConnectionSettings() {
  const { t } = useTranslation("sync");
  const openAddAccount = useUiStore((s) => s.openAddAccount);
  const { data: connections } = useBankConnections();
  const { reload, showError } = useSyncActions();
  const [confirmForget, setConfirmForget] = useState(false);
  const [settingPassword, setSettingPassword] = useState(false);
  const hasPassword = useProtectionStore((s) => s.status?.place) === "password";
  const hasConnections = (connections?.length ?? 0) > 0;

  async function handleForget() {
    try {
      await deleteVault();
      for (const c of connections ?? []) if (c.provider !== "scalable") await setBankConnectionStatus(c.id, "expired", null);
      await reload();
      toast.success(t("settings.forgetDone"));
    } catch (e) {
      showError(e);
    }
  }

  return (
    <SettingsGroup title={t("settings.title")}>
      {hasConnections && (
        <div className="py-4">
          <ConnectionList />
        </div>
      )}
      <SettingsRow label={t("settings.addTitle")} hint={t(hasConnections ? "settings.addHint" : "list.empty")}>
        <Button variant="outline" onClick={() => openAddAccount()}>
          <Plus /> {t("settings.add")}
        </Button>
      </SettingsRow>
      <div className="py-4">
        <ScheduleSetting />
      </div>
      {hasConnections && (
        <SettingsRow label={t("settings.credentials")} hint={t(hasPassword ? "settings.credentialsLocked" : "settings.credentialsHint")} info={t("settings.credentialsInfo")}>
          {!hasPassword && (
            <Button variant="outline" onClick={() => setSettingPassword(true)}>
              {t("settings.protect")}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setConfirmForget(true)}>
            {t("settings.forget")}
          </Button>
        </SettingsRow>
      )}
      <div className="py-4">
        <WatchSetting />
      </div>
      {settingPassword && <PasswordDialog action="set" onClose={() => setSettingPassword(false)} />}
      <ConfirmDialog
        open={confirmForget}
        onOpenChange={setConfirmForget}
        title={t("settings.forgetTitle")}
        description={t("settings.forgetText")}
        confirmLabel={t("settings.forgetConfirm")}
        cancelLabel={t("settings.cancel")}
        onConfirm={() => void handleForget()}
      />
    </SettingsGroup>
  );
}
