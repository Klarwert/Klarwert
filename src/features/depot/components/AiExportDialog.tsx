import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { loadExposures } from "@/db/repositories/exposure";
import { loadPortfolioReport } from "@/db/repositories/portfolio";
import { listSavingsPlans, listTargets } from "@/db/repositories/portfolioPlanning";
import { showErrorToast } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { buildAiText, fittingQuestions, questionText, type AiExportData, type AiQuestion } from "../aiExport";

async function loadData(depotIds: number[]): Promise<AiExportData> {
  const [report, targets, plans] = await Promise.all([loadPortfolioReport(depotIds, "max"), listTargets(), listSavingsPlans()]);
  // Sparpläne aus ausgeblendeten Depots gehören vielleicht jemand anderem im Haushalt.
  return { report, targets, plans: plans.filter((plan) => depotIds.includes(plan.asset_id)), exposures: await loadExposures(report.positions) };
}

/** Zeigt den Text, den der Nutzer selbst in eine KI einfügt. Beträge sind bei jedem Öffnen wieder aus. */
export function AiExportDialog({ depotIds, onClose }: { depotIds: number[]; onClose: () => void }) {
  const { t } = useTranslation("depot");
  const [picked, setPicked] = useState<AiQuestion[]>(["risks"]);
  const [ownQuestion, setOwnQuestion] = useState("");
  const [withAmounts, setWithAmounts] = useState(false);
  const { data } = useQuery({ queryKey: ["ai-export", depotIds], queryFn: () => loadData(depotIds), staleTime: 0, gcTime: 0 });

  const choices = useMemo(() => (data ? fittingQuestions(data) : []), [data]);
  const text = useMemo(() => {
    if (!data) return "";
    const questions = [...choices.filter((q) => picked.includes(q)).map((q) => questionText(q, data.report)), ownQuestion.trim()].filter(Boolean);
    return buildAiText(data, questions, withAmounts);
  }, [data, choices, picked, ownQuestion, withAmounts]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("ai.copied"));
      onClose();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[min(90vh,780px)] max-w-[640px] grid-rows-[auto_auto_auto_auto_minmax(7rem,1fr)_auto_auto]">
        <DialogHeader>
          <DialogTitle>{t("ai.title")}</DialogTitle>
          <DialogDescription>{t("ai.description")}</DialogDescription>
        </DialogHeader>

        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t("ai.pick")}</legend>
          <div className="flex flex-wrap gap-2">
            {data &&
              choices.map((question) => {
                const on = picked.includes(question);
                return (
                  <button
                    key={question}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPicked(on ? picked.filter((q) => q !== question) : [...picked, question])}
                    className={cn(
                      "rounded-pill px-3.5 py-1.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                      on ? "bg-brand/15 font-medium text-brand" : "bg-fill text-subtle hover:text-ink",
                    )}
                  >
                    {questionText(question, data.report)}
                  </button>
                );
              })}
          </div>
        </fieldset>
        <div className="space-y-1.5">
          <Label htmlFor="ai-question">{t("ai.ownQuestion")}</Label>
          <Input id="ai-question" value={ownQuestion} placeholder={t("ai.ownPlaceholder")} onChange={(e) => setOwnQuestion(e.target.value)} />
        </div>
        <div className="flex items-center gap-3">
          <Switch id="ai-amounts" checked={withAmounts} onCheckedChange={setWithAmounts} />
          <label htmlFor="ai-amounts" className="text-sm text-ink">
            {t("ai.amounts")}
            <span className="block text-xs text-subtle">{t("ai.amountsHint")}</span>
          </label>
        </div>

        <div className="flex min-h-0 flex-col">
          <p id="ai-preview" className="mb-2 text-sm font-medium text-ink">
            {t("ai.preview")}
          </p>
          <pre
            tabIndex={0}
            aria-labelledby="ai-preview"
            className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap rounded-control bg-fill p-3 font-mono text-xs leading-relaxed text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {text}
          </pre>
        </div>
        <p className="text-xs text-subtle">{t("ai.warning")}</p>
        <DialogFooter>
          <Button disabled={!data} onClick={() => void handleCopy()}>
            <Copy />
            {t("ai.copy")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
