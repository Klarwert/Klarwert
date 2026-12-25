import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PendingConnection } from "@/lib/sync/connect";
import { checkScalable, listScalableAccounts, SCALABLE_INSTALL_COMMANDS, SCALABLE_LOGIN_COMMAND } from "@/lib/sync/providers/scalable";
import { toSyncError, type SyncError } from "@/lib/sync/types";
import { CopyField } from "./CopyField";
import { ErrorNote } from "./ErrorNote";

export function ScalableSteps({ onConnected }: { onConnected: (pending: PendingConnection) => void }) {
  const { t } = useTranslation("sync");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);
  const [writable, setWritable] = useState(false);

  async function connect(allowWritable: boolean) {
    setBusy(true);
    setError(null);
    try {
      const { localReadOnly } = await checkScalable();
      if (!localReadOnly && !allowWritable) {
        setWritable(true);
        return;
      }
      const accounts = await listScalableAccounts();
      onConnected({ provider: "scalable", name: "Scalable Capital", config: {}, validUntil: null, accounts });
    } catch (e) {
      setError(toSyncError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-subtle">{t("scalable.intro")}</p>
      <div className="space-y-2">
        <p className="text-sm text-ink">{t("scalable.step1")}</p>
        {SCALABLE_INSTALL_COMMANDS.map((command) => (
          <CopyField key={command} value={command} />
        ))}
      </div>
      <p className="text-sm text-ink">{t("scalable.step2")}</p>
      <div className="space-y-2">
        <p className="text-sm text-ink">{t("scalable.step3")}</p>
        <CopyField value={SCALABLE_LOGIN_COMMAND} />
      </div>
      {error && <ErrorNote error={error} />}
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
