import { FileDrop } from "@/components/FileDrop";
import type { ImportWizardState } from "../useImportWizard";

export function FileStep({ wizard, onShowGuides }: { wizard: ImportWizardState; onShowGuides?: () => void }) {
  const { t, fileError, selectFile } = wizard;
  return (
    <div className="space-y-3">
      <FileDrop title={t("import.file.title")} hint={t("import.file.hint")} accept=".csv,.xlsx,.txt" onFiles={([file]) => selectFile(file)} />
      {fileError && (
        <p role="alert" className="text-sm text-negative">
          {fileError}
        </p>
      )}
      {onShowGuides && (
        <button type="button" className="text-sm text-brand hover:underline" onClick={onShowGuides}>
          {t("import.file.guides")}
        </button>
      )}
    </div>
  );
}
