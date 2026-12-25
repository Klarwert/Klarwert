import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Kleines „i“ neben einem Begriff. Erklärt beim Zeigen oder mit der Tabulatortaste, ohne Platz zu belegen. */
export function InfoTooltip({ text, className }: { text: string; className?: string }) {
  const { t } = useTranslation("app");
  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t("common.explain")}
          // Im Formular soll das Symbol weder absenden noch das Feld daneben auslösen.
          onClick={(e) => e.preventDefault()}
          className={cn("inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full text-subtle/70 transition-colors hover:text-ink focus-visible:text-ink", className)}
        >
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[280px] whitespace-pre-line text-xs leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  );
}
