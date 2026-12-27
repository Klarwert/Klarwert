import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { deleteAllData } from "@/db/repositories/backup";
import { listBankConnections } from "@/db/repositories/bankConnections";
import { deleteAutoBackups } from "@/lib/backups";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { previewRemoval, removeThesarium, showThesariumProgram } from "@/lib/protection";
import { disconnect } from "@/lib/sync/connect";
import { ENABLE_BANKING_CONSENTS_URL } from "@/lib/sync/providers/enableBanking";
import { deleteAllSecrets } from "@/lib/sync/vault";
import { cn, formatFileSize, systemName } from "@/lib/utils";

const CHOICES = ["restart", "keep", "everything"] as const;
type Choice = (typeof CHOICES)[number];

/** Beendet auch die Freigaben bei den Banken, solange die Zugangsdaten noch da sind. Liefert die Banken, bei denen das nicht ging. */
async function disconnectBanks(): Promise<string[]> {
  const stillGranted: string[] = [];
  for (const { id, name } of await listBankConnections()) if (!(await disconnect(id).catch(() => false))) stillGranted.push(name);
  return stillGranted;
}

/** Von vorn anfangen, nur die App entfernen oder alles restlos löschen. */
export function RemoveDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation(["schutz", "sync"]);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [keepBackups, setKeepBackups] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [stillGranted, setStillGranted] = useState<string[]>([]);
  const { data: remains } = useQuery({ queryKey: ["removal-preview"], queryFn: previewRemoval, enabled: choice === "everything" });

  const deletes = choice === "restart" || choice === "everything";
  const confirmed = !deletes || typed.trim().toLowerCase() === t("remove.word").toLowerCase();
  const deleted = (remains ?? []).filter((r) => !(keepBackups && r.in_documents));

  async function run() {
    setBusy(true);
    try {
      if (choice === "keep") {
        await showThesariumProgram();
        return;
      }
      // Danach ist Thesarium leer oder beendet, ein Hinweis käme zu spät. Ein zweiter Klick löscht dann.
      const left = await disconnectBanks();
      if (left.length > 0 && stillGranted.length === 0) {
        setStillGranted(left);
        setBusy(false);
        return;
      }
      if (choice === "everything") {
        await removeThesarium(keepBackups);
        return;
      }
      await deleteAllData();
      await deleteAllSecrets();
      if (!keepBackups) await deleteAutoBackups();
      // Rechnerwerte, Spaltenauswahl und Sprache
      localStorage.clear();
      window.location.reload();
    } catch (e) {
      showErrorToast(errorText(e));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t("remove.title")}</DialogTitle>
          <DialogDescription>{t("remove.text")}</DialogDescription>
        </DialogHeader>

        <div role="radiogroup" aria-label={t("remove.title")} className="space-y-2">
          {CHOICES.map((key) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={choice === key}
              onClick={() => {
                setChoice(key);
                setTyped("");
              }}
              className={cn(
                "flex w-full items-start gap-3 rounded-card border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                choice === key ? "border-brand bg-brand/[0.06]" : "border-border hover:bg-ink/[0.03]",
              )}
            >
              <span className={cn("mt-0.5 size-4 shrink-0 rounded-full border", choice === key ? "border-[5px] border-brand" : "border-subtle/60")} aria-hidden="true" />
              <span>
                <span className="block text-sm font-medium text-ink">{t(`remove.${key}.title`)}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-subtle">{t(`remove.${key}.text`)}</span>
              </span>
            </button>
          ))}
        </div>

        {choice && choice !== "restart" && <p className="text-xs leading-relaxed text-subtle">{t(`remove.program.${systemName()}`)}</p>}

        {deletes && (
          <div className="space-y-4">
            <div>
              <label className="flex items-center gap-2.5 text-sm text-ink">
                <Checkbox checked={keepBackups} onCheckedChange={(on) => setKeepBackups(on === true)} />
                {t(choice === "restart" ? "remove.keepBackups" : "remove.keepDocuments")}
              </label>
              {keepBackups && choice === "everything" && <p className="ml-7 mt-1 text-xs text-warning">{t("remove.needsCode")}</p>}
            </div>
            {choice === "everything" && deleted.length > 0 && (
              <details className="text-xs text-subtle">
                <summary className="cursor-pointer text-sm">{t("remove.list", { count: deleted.length })}</summary>
                <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto rounded-control bg-fill p-3">
                  {deleted.map((r) => (
                    <li key={r.path} className="flex justify-between gap-3">
                      <span className="min-w-0 select-text break-all">{r.path}</span>
                      <span className="num shrink-0">{formatFileSize(r.size, i18n.language)}</span>
                    </li>
                  ))}
                  <li>{t("remove.keychain")}</li>
                </ul>
              </details>
            )}
            {stillGranted.length > 0 && (
              <div role="alert" className="rounded-control bg-warning/15 px-3 py-2 text-sm text-ink">
                <p>
                  {t("sync:approval.left", { names: stillGranted.join(", ") })} {t("remove.approvalAgain")}
                </p>
                <button type="button" className="mt-1 text-xs underline" onClick={() => void openUrl(ENABLE_BANKING_CONSENTS_URL)}>
                  {t("sync:enableBanking.setup.open")}
                </button>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="remove-word">{t("remove.confirm", { word: t("remove.word") })}</Label>
              <Input id="remove-word" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </Button>
          {choice && (
            <Button variant={deletes ? "destructive" : "default"} disabled={busy || !confirmed} onClick={() => void run()}>
              {t(busy ? "unlocking" : `remove.${choice}.button`)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
