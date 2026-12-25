import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { backupTime, listAutoBackups, pickBackup, restoreAutoBackup, type AutoBackup } from "@/lib/backups";
import { formatDate } from "@/lib/dates";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { cn, formatFileSize } from "@/lib/utils";
import { useSettingsStore } from "@/stores/settingsStore";
import { CodeInput } from "./CodeInput";
import { useRecoveryCodeNoted } from "./useRecoveryCode";

/** Eine der automatischen Sicherungen auswählen und zurückholen. */
export function AutoBackupsDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation("schutz");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { data: backups } = useQuery({ queryKey: ["auto-backups"], queryFn: listAutoBackups });
  const [chosen, setChosen] = useState<AutoBackup | null>(null);
  /** Von einem Stick oder aus einer Cloud */
  const [picked, setPicked] = useState<AutoBackup | null>(null);
  const noted = useRecoveryCodeNoted();
  /** Nur nötig, wenn die Sicherung von einem anderen Gerät stammt */
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function restore() {
    if (!chosen) return;
    setBusy(true);
    try {
      if ((await restoreAutoBackup(chosen.path, code, !noted)) === "restored") {
        window.location.reload();
        return;
      }
      if (code) showErrorToast(t("wrongCode"));
      setCode(code ?? "");
    } catch (e) {
      showErrorToast(errorText(e));
    }
    setBusy(false);
  }

  const choose = (backup: AutoBackup) => {
    setChosen(backup);
    setCode(null);
  };

  async function pick() {
    try {
      const file = await pickBackup();
      if (!file) return;
      setPicked(file);
      choose(file);
    } catch (e) {
      showErrorToast(errorText(e));
    }
  }

  const shown = [...(picked ? [picked] : []), ...(backups ?? []).filter((b) => b.path !== picked?.path)];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("backups.title")}</DialogTitle>
          <DialogDescription>{t("backups.text")}</DialogDescription>
        </DialogHeader>
        {backups && shown.length === 0 && <p className="rounded-control bg-fill p-4 text-sm text-subtle">{t("backups.none")}</p>}
        <div role="radiogroup" aria-label={t("backups.title")} className="-mx-2 max-h-[300px] space-y-0.5 overflow-y-auto">
          {shown.map((backup) => {
            const at = backupTime(backup.name);
            const active = chosen?.path === backup.path;
            return (
              <button
                key={backup.path}
                type="button"
                role="radio"
                aria-checked={active}
                title={backup.path}
                onClick={() => choose(backup)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-control px-3 py-2.5 text-left text-sm text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  active ? "bg-ink/[0.08] font-medium" : "hover:bg-ink/[0.04]",
                )}
              >
                <span className="num">{at ? t("backups.at", { date: formatDate(at.date, dateFormat), time: at.time }) : backup.name}</span>
                <span className="num text-xs font-normal text-subtle">{formatFileSize(backup.size, i18n.language)}</span>
              </button>
            );
          })}
        </div>
        <button type="button" className="w-fit text-sm text-brand hover:underline" onClick={() => void pick()}>
          {t("backups.pick")}
        </button>
        {code !== null && (
          <div className="space-y-1.5">
            <Label htmlFor="backup-code">{t("code.label")}</Label>
            <CodeInput id="backup-code" value={code} onChange={setCode} />
            <p className="text-xs text-subtle">{t("backups.otherKey")}</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={!chosen || busy || code === ""} onClick={() => void restore()}>
            {t("backups.restore")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
