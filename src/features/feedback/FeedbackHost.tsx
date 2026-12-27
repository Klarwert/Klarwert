import { useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useQuery } from "@tanstack/react-query";
import { Bug, ChevronLeft, ChevronRight, FileSpreadsheet, Lightbulb, Store, TriangleAlert, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FileDrop } from "@/components/FileDrop";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { manualKey } from "@/features/import/useFileImport";
import { ShareSuggestionsDialog } from "@/features/kategorien/components/ShareSuggestionsDialog";
import { reportText, reportUrl, systemName, type ReportKind } from "@/lib/contribute";
import { showErrorToast } from "@/lib/errorToast";
import { readFormat } from "@/lib/import/fileFormat";
import { detectHeaderRowIndex, parseRawGrid } from "@/lib/import/parseFile";
import { looksPersonal } from "@/lib/personalData";
import { useFeedbackStore } from "@/stores/feedbackStore";
import { useImportStore } from "@/stores/importStore";

const ENTRIES: { view: "bug" | "idea" | "bank" | "merchants"; icon: LucideIcon }[] = [
  { view: "bug", icon: Bug },
  { view: "idea", icon: Lightbulb },
  { view: "bank", icon: FileSpreadsheet },
  { view: "merchants", icon: Store },
];

export function FeedbackHost() {
  const { view, close } = useFeedbackStore();
  if (view === null) return null;
  if (view === "merchants") return <ShareSuggestionsDialog onClose={close} />;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[85vh] max-w-[520px] overflow-y-auto">
        {view === "menu" && <Menu />}
        {(view === "bug" || view === "idea") && <Report key={view} kind={view} />}
        {view === "bank" && <BankFile />}
      </DialogContent>
    </Dialog>
  );
}

function Menu() {
  const { t } = useTranslation("feedback");
  const open = useFeedbackStore((s) => s.open);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>
      <ul className="-mx-2">
        {ENTRIES.map(({ view, icon: Icon }) => (
          <li key={view}>
            <button type="button" onClick={() => open(view)} className="flex w-full items-center gap-3 rounded-control px-2 py-2.5 text-left transition-colors hover:bg-accent">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-brand/10 text-brand">
                <Icon className="size-[17px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-ink">{t(`menu.${view}.title`)}</span>
                <span className="block text-xs text-subtle">{t(`menu.${view}.hint`)}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-subtle/60" />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function BackToMenu() {
  const { t } = useTranslation("feedback");
  const open = useFeedbackStore((s) => s.open);
  return (
    <button type="button" onClick={() => open()} className="-ml-1 mb-1 flex w-fit items-center text-sm text-brand hover:underline">
      <ChevronLeft className="size-4" />
      {t("back")}
    </button>
  );
}

function Report({ kind }: { kind: ReportKind }) {
  const { t } = useTranslation("feedback");
  const { text: initial, close } = useFeedbackStore();
  const [text, setText] = useState(initial);
  const { data: version = "" } = useQuery({ queryKey: ["app-version"], queryFn: getVersion, staleTime: Infinity });
  const empty = text.trim() === "";

  async function send() {
    try {
      await openUrl(reportUrl(kind, text, version));
      close();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <>
      <DialogHeader>
        <BackToMenu />
        <DialogTitle>{t(`menu.${kind}.title`)}</DialogTitle>
        <DialogDescription>{t(`report.${kind}.question`)}</DialogDescription>
      </DialogHeader>
      <textarea
        autoFocus
        rows={6}
        value={text}
        maxLength={4000}
        aria-label={t(`report.${kind}.question`)}
        placeholder={t(`report.${kind}.placeholder`)}
        onChange={(e) => setText(e.target.value)}
        className="w-full resize-y rounded-control bg-ink/[0.05] px-3 py-2 text-sm leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-fill"
      />
      {looksPersonal(text) && (
        <p role="alert" className="flex items-start gap-2 rounded-control bg-warning/15 px-3 py-2 text-sm text-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          {t("report.personal")}
        </p>
      )}
      <p className="text-xs text-subtle">
        {kind === "bug" && `${t("report.details", { version, system: systemName() })} `}
        {t("public")}
      </p>
      <DialogFooter>
        <Button
          variant="ghost"
          disabled={empty}
          onClick={() => void navigator.clipboard.writeText(reportText(kind, text, version)).then(() => toast.success(t("report.copied")))}
        >
          {t("report.copy")}
        </Button>
        <Button disabled={empty} onClick={() => void send()}>
          {t("continue")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Bekannte Dateien brauchen keinen Vorschlag. Bei allen anderen ordnet man im Import die Spalten zu, dort folgt das Angebot. */
function BankFile() {
  const { t } = useTranslation("feedback");
  const close = useFeedbackStore((s) => s.close);
  const enqueue = useImportStore((s) => s.enqueue);
  const [known, setKnown] = useState(false);

  async function check(file: File) {
    setKnown(false);
    try {
      const raw = await parseRawGrid(file);
      const headerRow = detectHeaderRowIndex(raw.grid);
      if (headerRow !== null && (await readFormat(raw, headerRow)).certain) {
        setKnown(true);
        return;
      }
      enqueue([{ file, key: manualKey(file), kind: "account" }]);
      close();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <>
      <DialogHeader>
        <BackToMenu />
        <DialogTitle>{t("menu.bank.title")}</DialogTitle>
        <DialogDescription>{t("bank.description")}</DialogDescription>
      </DialogHeader>
      <FileDrop title={t("bank.file")} hint={t("bank.fileHint")} accept=".csv,.xlsx,.txt" onFiles={([file]) => void check(file)} />
      {known && <p className="rounded-control bg-positive/10 px-3 py-2 text-sm text-ink">{t("bank.known")}</p>}
    </>
  );
}
