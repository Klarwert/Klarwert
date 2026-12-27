import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { repairDatabase, resetDatabase, runMigrations } from "@/db/migrate";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { Onboarding } from "@/features/onboarding/Onboarding";
import { AutoBackupsDialog } from "@/features/schutz/AutoBackupsDialog";
import { LockScreen } from "@/features/schutz/LockScreen";
import { RecoveryCodeScreen } from "@/features/schutz/RecoveryCodeScreen";
import { useRecoveryCodeNoted } from "@/features/schutz/useRecoveryCode";
import { WaitingScreen } from "@/features/schutz/WaitingScreen";
import { showApprovalNotice } from "@/features/sync/approvalNotice";
import { useApplyTheme } from "@/hooks/useTheme";
import { createAutoBackup } from "@/lib/backups";
import { detectContractsInAllAccounts } from "@/lib/contractDetection";
import { errorText, NewerDatabaseError } from "@/lib/errors";
import { ensureBuiltinBankProfiles } from "@/lib/import/bankProfiles";
import { forgetCredentials } from "@/lib/sync/connect";
import { deleteAllSecrets } from "@/lib/sync/vault";
import { reevaluateAllRuleBasedTransactions, rescanTransfersAndSavings } from "@/lib/pipeline";
import { encryptOldBackups } from "@/lib/protection";
import { queryClient } from "@/lib/queryClient";
import { announceUpdate, findUpdate, installUpdate, offerUpdate } from "@/lib/updater";
import { useProtectionStore } from "@/stores/protectionStore";
import { useSettingsStore } from "@/stores/settingsStore";

/** Startet die App: entsperren, Datenbank vorbereiten, Einstellungen laden, dann Einrichtung oder Übersicht. */
export function AppRoot() {
  useApplyTheme();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const load = useSettingsStore((s) => s.load);
  const loaded = useSettingsStore((s) => s.loaded);
  const onboardingDone = useSettingsStore((s) => s.onboardingDone);
  const currency = useSettingsStore((s) => s.currency);
  const privacyMode = useSettingsStore((s) => s.privacyMode);
  const protection = useProtectionStore((s) => s.status);
  const refreshProtection = useProtectionStore((s) => s.refresh);

  const start = useCallback(
    async (prepare: () => Promise<void>) => {
      try {
        await prepare();
        await Promise.all([load(), ensureBuiltinBankProfiles()]);
        setError(null);
        setReady(true);
        void searchUpdate();
        void improveOlderTransactions();
      } catch (e) {
        setError(e);
      }
    },
    [load],
  );

  /** Vor dem ersten Zugriff auf die Datenbank: Der native Teil schließt sie auf oder sagt, was fehlt. */
  const open = useCallback(async () => {
    try {
      const { state } = await refreshProtection();
      setError(null);
      if (state === "ready") await start(runMigrations);
    } catch (e) {
      setError(e);
    }
  }, [refreshProtection, start]);

  useEffect(() => void open(), [open]);

  if (error) return <StartError error={error} onAction={start} onRetry={protection?.state === "ready" ? undefined : open} />;
  if (protection && protection.state !== "ready") return <LockScreen status={protection} onRetry={open} />;
  if (!ready || !loaded) return <WaitingScreen forKey={protection === null} />;
  if (!onboardingDone) return <Onboarding />;

  // formatEur liest Währung und Privatmodus ohne Abo aus dem Speicher. Der neue Schlüssel baut die
  // Oberfläche bei einer Änderung neu auf, damit alle Beträge mitziehen.
  return (
    <CodeFirst>
      <AppShell key={`${currency}-${privacyMode}`} />
    </CodeFirst>
  );
}

/** Lässt eigene Daten erst zu, wenn der Wiederherstellungscode sicher abgelegt ist. */
function CodeFirst({ children }: { children: ReactNode }) {
  const demo = useSettingsStore((s) => s.demoData);
  const noted = useRecoveryCodeNoted();
  useEffect(() => {
    if (noted) void encryptOldBackups().catch((e) => console.warn("[Sicherung] Ältere Sicherungen nicht verschlüsselt", e));
  }, [noted]);
  if (demo || noted) return children;
  return noted === undefined ? <WaitingScreen forKey={false} /> : <RecoveryCodeScreen onDone={() => undefined} />;
}

/** Zählt mit jeder besseren Erkennung hoch, dann werden ältere Buchungen einmal neu geprüft. */
const DETECTION_VERSION = "3";

/** Nach einem Update einmalig: Bessere Erkennung und neue mitgelieferte Händler gelten auch für Buchungen, die schon da sind. */
async function improveOlderTransactions(): Promise<void> {
  try {
    const version = `${DETECTION_VERSION}.${await getSetting("merchant_list_version")}`;
    if ((await getSetting("detection_version")) === version) return;
    await rescanTransfersAndSavings();
    await reevaluateAllRuleBasedTransactions();
    await detectContractsInAllAccounts();
    await setSetting("detection_version", version);
    await queryClient.invalidateQueries();
  } catch (e) {
    console.warn("[Umbuchungen] Prüfung älterer Buchungen fehlgeschlagen", e);
  }
}

/** Nur wenn in den Einstellungen eingeschaltet. Ohne Internet passiert nichts. */
async function searchUpdate(): Promise<void> {
  try {
    if ((await getSetting("check_updates_on_startup")) !== "1") return;
    const version = await findUpdate();
    if (version) await announceUpdate(version);
  } catch {
    // Die Prüfung ist ein Extra und darf den Start nie stören.
  }
}

interface StartErrorProps {
  error: unknown;
  onAction: (prepare: () => Promise<void>) => Promise<void>;
  /** Gesetzt, wenn es schon beim Aufschließen hakt. Reparieren hilft dann nicht. */
  onRetry?: () => Promise<void>;
}

function StartError({ error, onAction, onRetry }: StartErrorProps) {
  const { t } = useTranslation(["app", "schutz"]);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const needsUpdate = error instanceof NewerDatabaseError;

  async function run(prepare: () => Promise<void>) {
    setBusy(true);
    await onAction(prepare);
    setBusy(false);
  }

  async function update() {
    setBusy(true);
    try {
      const version = await findUpdate();
      if (!version) toast.info(t("update.none"));
      else if (needsUpdate) await installUpdate(version);
      else offerUpdate(version);
    } catch {
      toast.info(t("update.offline"));
    }
    setBusy(false);
  }

  const reset = async () => {
    await createAutoBackup();
    await resetDatabase();
    const stillGranted = await forgetCredentials();
    if (stillGranted.length > 0) showApprovalNotice(stillGranted);
    await deleteAllSecrets();
  };

  // Liegt der Fehler an dieser Version, hilft vielleicht schon die nächste.
  const search = (
    <Button variant="outline" disabled={busy} onClick={() => void update()}>
      {t("update.search")}
    </Button>
  );

  return (
    <div className="flex h-screen items-center justify-center bg-canvas p-6 text-ink">
      <div className="card w-full max-w-lg space-y-4 p-6 shadow-raised">
        <h2 className="text-lg font-semibold tracking-tight">{t(needsUpdate ? "start.newerTitle" : "start.errorTitle")}</h2>
        <p className="text-sm text-subtle">{t(needsUpdate ? "start.newerText" : onRetry ? "start.openText" : "start.errorText")}</p>
        <div className="max-h-36 select-text overflow-auto rounded-control bg-fill p-3 font-mono text-xs text-subtle">
          {errorText(error)}
        </div>
        {onRetry && (
          <div className="flex justify-end gap-2">
            {search}
            <Button onClick={() => void onRetry()}>{t("schutz:retry")}</Button>
          </div>
        )}
        {needsUpdate && (
          <div className="flex justify-end">
            <Button disabled={busy} onClick={() => void update()}>
              {t(busy ? "start.busy" : "update.install")}
            </Button>
          </div>
        )}
        {!needsUpdate && !onRetry && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" className="text-negative" disabled={busy} onClick={() => setConfirmReset(true)}>
              {t("start.reset")}
            </Button>
            {search}
            <Button variant="outline" disabled={busy} onClick={() => setRestoring(true)}>
              {t("schutz:backups.open")}
            </Button>
            <Button disabled={busy} onClick={() => void run(repairDatabase)}>
              {t(busy ? "start.busy" : "start.repair")}
            </Button>
          </div>
        )}
      </div>
      {restoring && <AutoBackupsDialog onClose={() => setRestoring(false)} />}
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t("start.resetTitle")}
        description={t("start.resetText")}
        confirmLabel={t("start.resetConfirm")}
        cancelLabel={t("start.cancel")}
        onConfirm={() => void run(reset)}
      />
    </div>
  );
}
