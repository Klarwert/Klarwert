import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { SyncProviderId } from "@/db/types";
import { saveConnection, type AccountChoice, type PendingConnection } from "@/lib/sync/connect";
import type { SyncResult } from "@/lib/sync/engine";
import { AccountMapping } from "./AccountMapping";
import { ComdirectSteps } from "./ComdirectSteps";
import { EnableBankingSteps } from "./EnableBankingSteps";
import { ErrorNote } from "./ErrorNote";
import { ScalableSteps } from "./ScalableSteps";
import { useSyncActions } from "./useSync";

export interface ConnectTarget {
  provider: SyncProviderId;
  /** Enable Banking: gewünschte Bank, null = aus der Liste wählen */
  bankName: string | null;
  /** Gesetzt, wenn eine abgelaufene Verbindung erneuert wird */
  connectionId: number | null;
}

export function ConnectDialog({ target, onClose }: { target: ConnectTarget; onClose: () => void }) {
  const { t } = useTranslation(["sync", "app"]);
  const { run, reload, showError } = useSyncActions();
  const [pending, setPending] = useState<PendingConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SyncResult | null>(null);

  const title =
    target.provider === "enable_banking" ? (target.bankName ?? t("connect.otherBank")) : target.provider === "scalable" ? "Scalable Capital" : "comdirect";

  async function handleConfirm(choices: Record<string, AccountChoice>, ownerIds: number[]) {
    if (!pending) return;
    setBusy(true);
    try {
      const id = await saveConnection(pending, choices, ownerIds, target.connectionId);
      // Sofort abrufen: Banken geben ältere Buchungen nur kurz nach der Anmeldung heraus.
      const synced = await run(id, pending.client ? { client: pending.client } : null);
      setResult(synced);
      await reload();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }

  function handleClose() {
    if (busy) return;
    if (pending?.client && !result) void pending.client.logout();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="max-h-[90vh] max-w-[520px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {target.connectionId === null ? t("connect.title", { name: title }) : t("connect.renewTitle", { name: title })}
          </DialogTitle>
          <DialogDescription className="sr-only">{t("connect.description")}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4">
            {result.error ? (
              <>
                <p className="text-sm text-ink">{t("connect.savedWithError")}</p>
                <ErrorNote error={result.error} />
              </>
            ) : (
              <div className="flex gap-3" role="status">
                <CircleCheck className="size-5 shrink-0 text-positive" />
                <div className="space-y-1 text-sm">
                  <p className="font-medium text-ink">{t("connect.done")}</p>
                  <p className="text-subtle">
                    {t("connect.doneCount", { count: result.transactionsNew + result.depotTransactionsNew })}{" "}
                    {target.provider === "comdirect" ? t("connect.doneManual") : t("connect.doneAuto")}
                  </p>
                </div>
              </div>
            )}
            <Button className="w-full" onClick={onClose}>
              {t("connect.close")}
            </Button>
          </div>
        ) : pending ? (
          <AccountMapping
            pending={pending}
            connectionId={target.connectionId}
            busy={busy}
            onConfirm={(choices, ownerIds) => void handleConfirm(choices, ownerIds)}
          />
        ) : target.provider === "enable_banking" ? (
          <EnableBankingSteps bankName={target.bankName} onConnected={setPending} />
        ) : target.provider === "comdirect" ? (
          <ComdirectSteps onConnected={setPending} />
        ) : (
          <ScalableSteps onConnected={setPending} />
        )}
      </DialogContent>
    </Dialog>
  );
}
