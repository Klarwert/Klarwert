import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { appConfigDir } from "@tauri-apps/api/path";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { openPath } from "@tauri-apps/plugin-opener";
import { FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { exportBackupJson, exportCsvBackup, importBackupJson, readBackup } from "@/db/repositories/backup";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { AutoBackupsDialog } from "@/features/schutz/AutoBackupsDialog";
import { decryptBackup, encryptBackup, isEncryptedBackup } from "@/lib/backupCrypto";
import { backupTime, chooseBackupFolder, createAutoBackup, forgetBackupFolder, getBackupFolders, listAutoBackups } from "@/lib/backups";
import { formatDate, timestampToIsoDate, todayIso } from "@/lib/dates";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "@/lib/passwords";
import { useSettingsStore } from "@/stores/settingsStore";

const INTERVALS = ["daily", "weekly", "off"] as const;

/** Führt etwas aus und meldet Fehler in einem Satz. */
async function attempt(action: () => Promise<unknown>) {
  try {
    await action();
  } catch (e) {
    showErrorToast(errorText(e));
  }
}

/** Automatische Sicherungen und Backups zum Mitnehmen. */
export function BackupSettings() {
  const { t } = useTranslation(["profil", "app"]);
  return (
    <>
      <SettingsGroup title={t("backup.autoTitle")} description={t("backup.autoText")}>
        <AutoBackupRows />
      </SettingsGroup>
      <SettingsGroup title={t("backup.fileTitle")} description={t("backup.fileText")}>
        <FileBackupRows />
      </SettingsGroup>
    </>
  );
}

/** Wo die Datenbank liegt. Wer sie von Hand sichern oder finden will, muss nicht suchen. */
export function StorageRow() {
  const { t } = useTranslation("profil");
  const { data: folder } = useQuery({ queryKey: ["app-config-dir"], queryFn: appConfigDir });
  if (!folder) return null;
  return (
    <SettingsRow label={t("data.dbPath")} hint={<FolderPath path={folder} />} info={t("data.dbPathHint")}>
      <Button variant="ghost" onClick={() => void attempt(() => openPath(folder))}>
        <FolderOpen /> {t("data.openFolder")}
      </Button>
    </SettingsRow>
  );
}

function AutoBackupRows() {
  const { t } = useTranslation(["profil", "app"]);
  const queryClient = useQueryClient();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { data: interval } = useQuery({ queryKey: ["setting", "auto_backup"], queryFn: () => getSetting("auto_backup") });
  const { data: backups } = useQuery({ queryKey: ["auto-backups"], queryFn: listAutoBackups });
  const { data: folders } = useQuery({ queryKey: ["backup-folders"], queryFn: getBackupFolders });
  const [restoring, setRestoring] = useState(false);
  const [busy, setBusy] = useState(false);
  const newest = backups?.[0] && backupTime(backups[0].name);

  const reload = () => Promise.all([["auto-backups"], ["backup-folders"], ["security-report"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })));

  async function backUp() {
    setBusy(true);
    await attempt(async () => {
      const { verified, copied } = await createAutoBackup();
      if (!verified) showErrorToast(t("backup.damaged"));
      else if (copied === false) showErrorToast(t("backup.copyFailed"));
      else toast.success(t("backup.done"));
      await reload();
    });
    setBusy(false);
  }

  return (
    <>
      <SettingsRow label={t("backup.interval")} htmlFor="auto-backup" hint={newest ? t("backup.last", { date: formatDate(newest.date, dateFormat), time: newest.time }) : t("backup.never")} info={t("backup.keepInfo")}>
        <Button variant="ghost" disabled={busy} onClick={() => void backUp()}>
          {t("backup.now")}
        </Button>
        <Select value={interval ?? "daily"} onValueChange={(v) => void setSetting("auto_backup", v as (typeof INTERVALS)[number]).then(() => queryClient.invalidateQueries({ queryKey: ["setting", "auto_backup"] }))}>
          <SelectTrigger id="auto-backup" className="w-[170px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {INTERVALS.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`backup.intervals.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label={t("backup.folder")} hint={folders?.chosen ? <FolderPath path={folders.chosen} missing={!folders.available} /> : t("backup.folderHint")}>
        {folders?.chosen && (
          <Button variant="ghost" onClick={() => void attempt(() => forgetBackupFolder().then(reload))}>
            {t("backup.folderForget")}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() =>
            void attempt(async () => {
              if (!(await chooseBackupFolder())) return;
              await backUp();
            })
          }
        >
          {t(folders?.chosen ? "backup.folderChange" : "backup.folderChoose")}
        </Button>
      </SettingsRow>
      <SettingsRow label={t("backup.restoreAuto")} hint={folders?.standard && <FolderPath path={folders.standard} />}>
        {folders?.standard && (
          <Button variant="ghost" onClick={() => void attempt(() => openPath(folders.standard ?? ""))}>
            <FolderOpen /> {t("data.openFolder")}
          </Button>
        )}
        <Button variant="outline" disabled={!backups?.length} onClick={() => setRestoring(true)}>
          {t("backup.choose")}
        </Button>
      </SettingsRow>
      {restoring && <AutoBackupsDialog onClose={() => setRestoring(false)} />}
    </>
  );
}

function FolderPath({ path, missing = false }: { path: string; missing?: boolean }) {
  const { t } = useTranslation("profil");
  return (
    <>
      <span className="break-all">{path}</span>
      {missing && <span className="block text-warning">{t("backup.folderMissing")}</span>}
    </>
  );
}

function FileBackupRows() {
  const { t } = useTranslation(["profil", "app"]);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [exporting, setExporting] = useState(false);
  const [locked, setLocked] = useState<string | null>(null);
  const [restore, setRestore] = useState<{ json: string; date: string; count: number } | null>(null);

  /** Erst prüfen und zeigen, was in der Datei steckt. Ersetzt wird nach der Bestätigung. */
  async function inspect(json: string) {
    const backup = await readBackup(json);
    setRestore({ json, date: timestampToIsoDate(backup.exported_at), count: backup.tables.transactions.length });
  }

  async function handleExport(password: string) {
    const path = await save({ defaultPath: `thesarium-backup-${todayIso()}.json`, filters: [{ name: t("data.jsonFile"), extensions: ["json"] }] });
    if (!path) return;
    const json = await exportBackupJson();
    await writeTextFile(path, password ? await encryptBackup(json, password) : json);
    setExporting(false);
    toast.success(t("data.exportSuccess"));
  }

  return (
    <>
      <SettingsRow label={t("data.exportJson")} hint={t("data.hint")}>
        <Button variant="outline" onClick={() => setExporting(true)}>
          {t("backup.saveFile")}
        </Button>
      </SettingsRow>
      <SettingsRow label={t("data.importJson")} hint={t("backup.openHint")}>
        <Button variant="outline" asChild>
          <label className="cursor-pointer focus-within:ring-2 focus-within:ring-ring/50">
            {t("backup.openFile")}
            <input
              type="file"
              accept=".json"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file)
                  void attempt(async () => {
                    const text = await file.text();
                    if (isEncryptedBackup(text)) setLocked(text);
                    else await inspect(text);
                  });
              }}
            />
          </label>
        </Button>
      </SettingsRow>
      <SettingsRow label={t("data.exportCsv")} hint={t("backup.csvHint")}>
        <Button
          variant="outline"
          onClick={() =>
            void attempt(async () => {
              const path = await exportCsvBackup();
              if (path) toast.success(t("data.exportCsvSuccess", { path }));
            })
          }
        >
          {t("backup.saveFile")}
        </Button>
      </SettingsRow>

      {exporting && <PasswordDialog mode="new" onClose={() => setExporting(false)} onSubmit={(password) => attempt(() => handleExport(password))} />}
      {locked && (
        <PasswordDialog
          mode="open"
          onClose={() => setLocked(null)}
          onSubmit={(password) =>
            attempt(async () => {
              await inspect(await decryptBackup(locked, password));
              setLocked(null);
            })
          }
        />
      )}
      <ConfirmDialog
        open={restore !== null}
        onOpenChange={(open) => !open && setRestore(null)}
        title={t("data.restoreTitle")}
        description={restore ? t("data.restoreText", { date: formatDate(restore.date, dateFormat), count: restore.count }) : ""}
        confirmLabel={t("data.restoreConfirm")}
        cancelLabel={t("app:common.cancel")}
        onConfirm={() =>
          restore &&
          void attempt(async () => {
            await createAutoBackup();
            await importBackupJson(restore.json);
            window.location.reload();
          })
        }
      />
    </>
  );
}

/** Beim Sichern ist das Passwort freiwillig, beim Öffnen einer geschützten Datei nötig. */
function PasswordDialog({ mode, onClose, onSubmit }: { mode: "new" | "open"; onClose: () => void; onSubmit: (password: string) => Promise<void> }) {
  const { t } = useTranslation(["profil", "schutz", "app"]);
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [busy, setBusy] = useState(false);
  // Ohne Wiederholung lässt sich nicht speichern, deshalb zählt auch das leere Feld als verschieden.
  const problem = mode === "open" || password === "" ? null : (passwordProblem(password, repeated) ?? (repeated === "" ? "differs" : null));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[420px]">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void onSubmit(password).finally(() => {
              setBusy(false);
              // War das Passwort falsch, kann man es gleich neu eintippen.
              if (mode === "open") setPassword("");
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>{t(mode === "new" ? "data.exportJson" : "data.importJson")}</DialogTitle>
            <DialogDescription>{t(mode === "new" ? "data.passwordNew" : "data.passwordOpen")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="backup-password">{t(mode === "new" ? "data.passwordOptional" : "data.password")}</Label>
            <Input id="backup-password" type="password" autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {mode === "new" && password !== "" && (
            <div className="space-y-1.5">
              <Label htmlFor="backup-password-repeat">{t("data.passwordRepeat")}</Label>
              <Input id="backup-password-repeat" type="password" autoComplete="new-password" value={repeated} onChange={(e) => setRepeated(e.target.value)} />
              <p className="text-xs text-subtle">{problem ? t(`schutz:lock.${problem}`, { count: MIN_PASSWORD_LENGTH }) : t("data.passwordWarning")}</p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("app:common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || problem !== null || (mode === "open" && password === "")}>
              {t(mode === "open" ? "data.passwordUnlock" : password ? "data.saveEncrypted" : "data.saveOpen")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
