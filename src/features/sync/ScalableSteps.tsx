import { useState } from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PendingConnection } from "@/lib/sync/connect";
import { approveScalableProgram, scalableProgram } from "@/lib/sync/native";
import {
  checkScalable,
  listScalableAccounts,
  SCALABLE_DOWNLOAD_URL,
  SCALABLE_INSTALL_COMMANDS,
  SCALABLE_WEB_URL,
  scalableLoginCommand,
} from "@/lib/sync/providers/scalable";
import { toSyncError, type SyncError } from "@/lib/sync/types";
import { systemName } from "@/lib/utils";
import { CopyField } from "./CopyField";
import { ErrorNote } from "./ErrorNote";
import { Step, Steps } from "./Steps";

const HOMEBREW_URL = "https://brew.sh/de/";

interface Props {
  /** Programm und Freigabe gibt es schon, nur die Anmeldung ist abgelaufen. */
  renewing?: boolean;
  onConnected: (pending: PendingConnection) => void;
}

export function ScalableSteps({ renewing = false, onConnected }: Props) {
  const { t } = useTranslation("sync");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);
  const [writable, setWritable] = useState(false);
  /** Gefundenes Programm, das der Nutzer noch nicht bestätigt hat */
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(!renewing);
  const system = systemName();

  async function connect(allowWritable: boolean, approvedPath?: string) {
    setBusy(true);
    setError(null);
    setUnconfirmed(null);
    try {
      if (approvedPath) await approveScalableProgram(approvedPath);
      const program = await scalableProgram();
      if (program && !program.approved) {
        setUnconfirmed(program.path);
        return;
      }
      const { localReadOnly } = await checkScalable();
      if (!localReadOnly && !allowWritable) {
        setWritable(true);
        return;
      }
      const accounts = await listScalableAccounts();
      onConnected({ provider: "scalable", name: "Scalable Capital", config: {}, validUntil: null, accounts });
    } catch (e) {
      const failure = toSyncError(e);
      setError(failure);
      if (failure.code === "not_installed") setShowAll(true);
    } finally {
      setBusy(false);
    }
  }

  const login = (
    <>
      <p className="text-sm text-subtle">{t(`scalable.login.${system}`)}</p>
      <CopyField value={scalableLoginCommand(system)} />
      <p className="text-xs text-subtle">{t("scalable.login.after")}</p>
    </>
  );

  return (
    <div className="space-y-5">
      <p className="text-sm text-subtle">{t(showAll ? "scalable.intro" : "scalable.renewIntro")}</p>
      {showAll ? (
        <Steps>
          <Step number={1} title={t("scalable.allow.title")}>
            <ul className="list-disc space-y-1.5 pl-4 text-sm text-subtle marker:text-subtle/60">
              <li>{t("scalable.allow.web")}</li>
              <li>{t("scalable.allow.path")}</li>
              <li>{t("scalable.allow.toggle")}</li>
              <li>{t("scalable.allow.confirm")}</li>
            </ul>
            <Button type="button" variant="outline" size="sm" onClick={() => void openUrl(SCALABLE_WEB_URL)}>
              <ExternalLink />
              {t("scalable.allow.open")}
            </Button>
          </Step>
          <Step number={2} title={t("scalable.install.title")}>
            <p className="text-sm text-subtle">{t(`scalable.install.${system}`)}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void openUrl(SCALABLE_DOWNLOAD_URL)}>
              <ExternalLink />
              {t("scalable.install.open")}
            </Button>
            {system === "mac" && (
              <details className="text-sm">
                <summary className="cursor-pointer text-xs text-brand hover:underline">{t("scalable.brew.title")}</summary>
                <div className="space-y-2 pt-2">
                  <p className="text-xs text-subtle">
                    {t("scalable.brew.first")}{" "}
                    <button type="button" className="text-brand hover:underline" onClick={() => void openUrl(HOMEBREW_URL)}>
                      brew.sh
                    </button>
                  </p>
                  {SCALABLE_INSTALL_COMMANDS.map((command) => (
                    <CopyField key={command} value={command} />
                  ))}
                </div>
              </details>
            )}
          </Step>
          <Step number={3} title={t("scalable.login.title")}>
            {login}
          </Step>
        </Steps>
      ) : (
        <div className="space-y-2.5">
          {login}
          <button type="button" className="text-xs text-brand hover:underline" onClick={() => setShowAll(true)}>
            {t("scalable.showAll")}
          </button>
        </div>
      )}
      {error && <ErrorNote error={error} />}
      {unconfirmed && (
        <div role="alert" className="space-y-2.5 rounded-control bg-fill px-3 py-2.5 text-sm text-ink">
          <p>{t("scalable.program.found")}</p>
          <p className="select-text break-all font-mono text-xs">{unconfirmed}</p>
          <p className="text-subtle">{t("scalable.program.question")}</p>
          <Button size="sm" disabled={busy} onClick={() => void connect(false, unconfirmed)}>
            {t("scalable.program.approve")}
          </Button>
        </div>
      )}
      {writable && (
        <div role="alert" className="space-y-2 rounded-control bg-warning/15 px-3 py-2 text-sm text-ink">
          <p>{t("scalable.writable")}</p>
          <button type="button" className="text-xs underline" disabled={busy} onClick={() => void connect(true)}>
            {t("scalable.continueAnyway")}
          </button>
        </div>
      )}
      <Button className="w-full" disabled={busy} onClick={() => void connect(false)}>
        {busy && <Loader2 className="animate-spin" />}
        {t("scalable.check")}
      </Button>
    </div>
  );
}
