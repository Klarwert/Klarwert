import { Progress } from "@/components/ui/progress";
import type { ImportWizardState } from "../useImportWizard";

export function ProgressStep({ wizard }: { wizard: ImportWizardState }) {
  const { t, progress } = wizard;
  const done = progress?.phase === "saving" && progress.total > 0 ? (progress.done / progress.total) * 100 : progress?.phase === "reading" ? 0 : 100;
  return (
    <div className="space-y-3 py-8 text-center">
      <Progress value={progress ? done : 0} />
      <p role="status" className="text-sm text-subtle">
        {progress ? t(`import.progress.${progress.phase}`, { done: progress.done, total: progress.total }) : t("common.loading")}
      </p>
    </div>
  );
}
