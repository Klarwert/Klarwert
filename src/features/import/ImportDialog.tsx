import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { openPath } from "@tauri-apps/plugin-opener";
import { Check, CircleAlert, FileSpreadsheet, FolderOpen, Loader2, Plus, RefreshCw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { FileDrop } from "@/components/FileDrop";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { ignoreImportFile, listImportFiles, type ImportFileRow } from "@/db/repositories/importFiles";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { ConnectionList } from "@/features/sync/ConnectionList";
import { ScheduleSetting } from "@/features/sync/ScheduleSetting";
import { useBankConnections } from "@/features/sync/useSync";
import { formatDate, timestampToIsoDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { ensureImportFolder, reopenImportFile } from "@/lib/import/importFolder";
import { PROVIDERS } from "@/lib/providers/guides";
import { useImportStore } from "@/stores/importStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";
import { useFileImport } from "./useFileImport";

const HISTORY_LENGTH = 12;
const WATCH_OPTIONS = ["off", "downloads", "own"] as const;

/** Diese lassen sich verbinden und kommen am häufigsten vor. Alle anderen stehen in der Auswahl dahinter. */
const QUICK_PROVIDERS = PROVIDERS.filter((p) => p.popular && (p.connect || p.group === "bank"));

/** Der eine Ort für neue Daten: verbinden, Zeitplan, Dateien, und was zuletzt passiert ist. */
export function ImportDialog() {
  const { t } = useTranslation(["app", "sync"]);
  const setOpen = useImportStore((s) => s.setDialogOpen);
  const openAddAccount = useUiStore((s) => s.openAddAccount);
  const { data: connections } = useBankConnections();
  const { receiveFiles } = useFileImport();
  const [busy, setBusy] = useState(false);
  const connected = (connections?.length ?? 0) > 0;

  async function handleFiles(files: File[]) {
    setBusy(true);
    try {
      await receiveFiles(files);
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setBusy(false);
    }
  }

  const add = (providerId?: string) => {
    setOpen(false);
    openAddAccount(providerId);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && setOpen(false)}>
      <DialogContent className="flex max-h-[85vh] max-w-[560px] flex-col">
        <DialogHeader>
          <DialogTitle>{t("import.auto.title")}</DialogTitle>
          <DialogDescription>{t("import.auto.description")}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto">
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <RefreshCw className="size-4 text-brand" aria-hidden="true" />
              {t("import.auto.byItself")}
            </h3>
            {connected ? (
              <ConnectionList />
            ) : (
              <p className="text-sm text-subtle">{t("import.auto.connectText")}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {!connected &&
                QUICK_PROVIDERS.map((p) => (
                  <Button key={p.id} variant="outline" size="sm" onClick={() => add(p.id)}>
                    {p.name}
                  </Button>
                ))}
              <Button variant="outline" size="sm" onClick={() => add()}>
                <Plus />
                {t(connected ? "import.auto.connectMore" : "import.auto.connectOther")}
              </Button>
            </div>
            <ScheduleSetting />
          </section>
          <section className="space-y-4 border-t border-border pt-6">
            <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
              <FileSpreadsheet className="size-4 text-brand" aria-hidden="true" />
              {t("import.auto.byFile")}
            </h3>
            <div className="space-y-2">
              {busy ? (
                <p className="flex items-center justify-center gap-2 rounded-card border border-dashed border-border px-6 py-12 text-sm text-subtle" role="status">
                  <Loader2 className="size-4 animate-spin" />
                  {t("import.auto.reading")}
                </p>
              ) : (
                <FileDrop title={t("import.auto.drop")} hint={t("import.auto.dropHint")} accept=".csv,.xlsx,.txt" multiple onFiles={(files) => void handleFiles(files)} />
              )}
              <button type="button" className="text-sm text-brand hover:underline" onClick={() => add()}>
                {t("import.auto.guides")}
              </button>
            </div>
            <WatchSetting />
            <ImportHistory />
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Welchen Ordner Thesarium im Blick behält. */
export function WatchSetting() {
  const { t } = useTranslation("app");
  const { scanInBackground } = useFileImport();
  const { data: watch, refetch } = useQuery({ queryKey: ["setting", "import_watch"], queryFn: () => getSetting("import_watch") });

  async function choose(value: (typeof WATCH_OPTIONS)[number]) {
    try {
      if (value === "own") await ensureImportFolder();
      await setSetting("import_watch", value);
      await refetch();
      await scanInBackground();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-ink">
        {t("import.auto.watch")}
        <InfoTooltip text={t("import.auto.watchHelp")} />
      </h3>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label={t("import.auto.watch")}
          value={watch ?? "off"}
          options={WATCH_OPTIONS.map((value) => ({ value, label: t(`import.auto.folders.${value}`) }))}
          onChange={(value) => void choose(value)}
        />
        {watch === "own" && (
          <Button variant="ghost" size="sm" onClick={() => void ensureImportFolder().then(openPath).catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e)))}>
            <FolderOpen />
            {t("import.auto.openFolder")}
          </Button>
        )}
      </div>
      <p className="text-xs text-subtle">{t(`import.auto.folderHint.${watch ?? "off"}`)}</p>
    </section>
  );
}

function ImportHistory() {
  const { t } = useTranslation("app");
  const { data: files } = useQuery({ queryKey: ["import-files", "history"], queryFn: () => listImportFiles(HISTORY_LENGTH) });
  if (!files || files.length === 0) return null;
  const sorted = [...files].sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
  return (
    <section>
      <h3 className="mb-1 text-sm font-medium text-ink">{t("import.auto.history")}</h3>
      <ul className="divide-y divide-border">
        {sorted.map((file) => (
          <HistoryRow key={file.id} file={file} />
        ))}
      </ul>
    </section>
  );
}

function HistoryRow({ file }: { file: ImportFileRow }) {
  const { t } = useTranslation("app");
  const queryClient = useQueryClient();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const enqueue = useImportStore((s) => s.enqueue);
  const key = { folder: file.folder, name: file.name, size: file.size, modifiedMs: file.modified_ms };

  async function assign() {
    try {
      enqueue([{ file: await reopenImportFile(key), key, kind: file.kind ?? "account" }]);
    } catch (e) {
      console.warn("[Import] Datei nicht mehr lesbar", e);
      showErrorToast(t("import.auto.gone", { name: file.name }));
    }
  }

  const detail =
    file.reason === "paypal"
      ? [t("import.auto.reason.paypal"), file.rows_known > 0 && t("import.auto.paypalRows", { count: file.rows_known })].filter(Boolean).join(" · ")
      : file.status === "imported"
      ? [file.asset_name, file.rows_new > 0 ? t("import.auto.rowsNew", { count: file.rows_new }) : t("import.auto.nothingNew")].filter(Boolean).join(" · ")
      : t(`import.auto.reason.${file.reason ?? "error"}`);
  const Icon = file.status === "imported" ? Check : file.status === "waiting" ? FileSpreadsheet : CircleAlert;

  return (
    <li className="flex items-center gap-3 py-2.5 text-sm">
      <Icon className={`size-4 shrink-0 ${{ imported: "text-positive", waiting: "text-warning", failed: "text-negative", ignored: "text-subtle" }[file.status]}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-ink" title={file.name}>{file.name}</p>
        <p className="text-xs text-subtle">{detail}</p>
      </div>
      {file.status === "imported" ? (
        <span className="num shrink-0 text-xs text-subtle">{formatDate(timestampToIsoDate(file.created_at), dateFormat)}</span>
      ) : (
        <>
          {file.status === "waiting" && (
            <Button size="sm" variant="outline" onClick={() => void assign()}>
              {t("import.auto.assign")}
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("import.auto.ignore")}
            title={t("import.auto.ignore")}
            onClick={() => void ignoreImportFile(file.id).then(() => queryClient.invalidateQueries({ queryKey: ["import-files"] }))}
          >
            <X className="size-4" />
          </Button>
        </>
      )}
    </li>
  );
}
