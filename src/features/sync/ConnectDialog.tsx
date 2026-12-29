import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getSyncedAssets } from "@/db/repositories/bankConnections";
import { fintsBanksOf } from "@/lib/providers/ways";
import { disconnectReplaced, saveConnection, suggestChoices, type AccountChoice, type PendingConnection } from "@/lib/sync/connect";
import type { SyncResult } from "@/lib/sync/engine";
import { needsPin } from "@/lib/sync/types";
import type { ConnectTarget } from "@/stores/syncStore";
import { AccountMapping } from "./AccountMapping";
import { showApprovalNotice } from "./approvalNotice";
import { ComdirectSteps } from "./ComdirectSteps";
import { EnableBankingSteps } from "./EnableBankingSteps";
import { ErrorNote } from "./ErrorNote";
import { FintsSteps } from "./FintsSteps";
import { PasswordAdvice, usePasswordAdvice } from "./PasswordAdvice";
import { ScalableSteps } from "./ScalableSteps";
import { useSyncActions } from "./useSync";
import { useFintsBanks } from "./WayCards";

interface Props {
  target: ConnectTarget;
  onClose: () => void;
  /** Zurück zur Auswahl, falls es auf diesem Weg nicht klappt */
  onOtherWay?: () => void;
}

export function ConnectDialog({ target, onClose, onOtherWay }: Props) {
  const { t } = useTranslation(["sync", "app"]);
  const { run, reload, showError } = useSyncActions();
  const [pending, setPending] = useState<PendingConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SyncResult | null>(null);
  const renewing = target.connectionId !== null;

  const { data: fintsBanks } = useFintsBanks();
  const { provider } = target;

  // Scalable speichert bei Thesarium keinen Zugang, da gibt es nichts zusätzlich zu schützen.
  const advice = usePasswordAdvice(!renewing && provider !== "scalable");

  const title = provider === "scalable" ? "Scalable Capital" : provider === "comdirect" ? "comdirect" : (target.bankName ?? t("connect.otherBank"));

  /** Beim Erneuern sind alle Konten schon zugeordnet, dann geht es ohne Rückfrage weiter. */
  async function handleConnected(connected: PendingConnection) {
    setPending(connected);
    if (!renewing) return;
    const { choices, complete } = await suggestChoices(connected, target.connectionId);
    if (complete) await save(connected, choices, []);
  }

  async function save(connected: PendingConnection, choices: Record<string, AccountChoice>, ownerIds: number[]) {
    setBusy(true);
    try {
      const synced = await getSyncedAssets();
      const before = Object.values(choices).flatMap((c) => (c.mode === "existing" ? (synced.get(c.assetId)?.id ?? []) : []));
      const id = await saveConnection(connected, choices, ownerIds, target.connectionId);
      // Sofort abrufen: Banken geben ältere Buchungen nur kurz nach der Anmeldung heraus.
      const first = await run(id, connected.client ? { client: connected.client } : null);
      setResult(first);
      if (first && !first.error) {
        const stillGranted = await disconnectReplaced([...new Set(before)].filter((other) => other !== id));
        if (stillGranted.length > 0) showApprovalNotice(stillGranted);
      }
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
            {t(renewing ? "connect.renewTitle" : "connect.title", { name: title })}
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
                  <p className="font-medium text-ink">{t(renewing ? "connect.renewed" : "connect.done")}</p>
                  <p className="text-subtle">
                    {t("connect.doneCount", { count: result.transactionsNew + result.depotTransactionsNew })}{" "}
                    {needsPin(provider) ? t("connect.doneManual", { name: title }) : t("connect.doneAuto")}
                  </p>
                </div>
              </div>
            )}
            <Button className="w-full" onClick={onClose}>
              {t("connect.close")}
            </Button>
          </div>
        ) : pending && busy && renewing ? (
          <p className="flex items-center gap-2 py-6 text-sm text-subtle" role="status">
            <Loader2 className="size-4 animate-spin" />
            {t("mapping.loading")}
          </p>
        ) : pending ? (
          <AccountMapping
            pending={pending}
            connectionId={target.connectionId}
            busy={busy}
            onConfirm={(choices, ownerIds) => void save(pending, choices, ownerIds)}
          />
        ) : advice.open === undefined ? null : advice.open ? (
          <PasswordAdvice onLater={advice.dismiss} />
        ) : provider === "fints" ? (
          fintsBanks && (
            <FintsSteps
              candidates={target.fints?.code ? fintsBanks.filter((b) => b.code === target.fints?.code) : fintsBanksOf({ fints: target.fints?.group }, fintsBanks)}
              banks={fintsBanks}
              onConnected={(connected) => void handleConnected(connected)}
            />
          )
        ) : provider === "enable_banking" ? (
          <EnableBankingSteps bankName={target.bankName} renewing={renewing} onConnected={(connected) => void handleConnected(connected)} />
        ) : provider === "comdirect" ? (
          <ComdirectSteps onConnected={(connected) => void handleConnected(connected)} />
        ) : (
          <ScalableSteps renewing={renewing} onConnected={(connected) => void handleConnected(connected)} />
        )}
        {onOtherWay && !pending && !result && (
          <button type="button" className="mx-auto block text-sm text-brand hover:underline" onClick={onOtherWay}>
            {t("ways.other")}
          </button>
        )}
      </DialogContent>
    </Dialog>
  );
}
