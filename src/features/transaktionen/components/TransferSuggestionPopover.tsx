import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getCategorizationLogForTransaction } from "@/db/repositories/merchants";

interface TransferSuggestionPopoverProps {
  transactionId: number;
  /** Anzeigetext des Badges: Zielkategorie ("Kontentransfer") oder Sparzweck ("Sparen: Urlaub"). */
  label: string;
  onConfirm: () => void;
  onDismiss: () => void;
}

/**
 * Kategorie-Badge für einen vorgeschlagenen (noch nicht bestätigten) Transfer: gestrichelt/gedimmt
 * dargestellt statt eines vollen Badges, mit Bestätigen/Trennen-Popover. Ersetzt das frühere
 * separate "Transfer?"-Badge in der Empfänger-Spalte – die Kategorie-Zelle allein trägt jetzt die
 * Information, konsistent mit jeder anderen Buchung (siehe Bugfix-Runde 3, Punkt 3).
 */
export function TransferSuggestionPopover({ transactionId, label, onConfirm, onDismiss }: TransferSuggestionPopoverProps) {
  const { t } = useTranslation("transaktionen");
  const { data: log } = useQuery({
    queryKey: ["categorization-log", transactionId],
    queryFn: () => getCategorizationLogForTransaction(transactionId),
  });

  // Die Konfidenz vergibt pipeline.ts: 1 sicher, 0,8 nur eigener Name, sonst Gegenbuchung.
  const detectionLabel =
    log?.matched_by !== "transfer"
      ? t("transferSuggestion.detectedGeneric")
      : log.confidence >= 1
        ? t("transferSuggestion.detectedByIban")
        : log.confidence === 0.8
          ? t("transferSuggestion.detectedByName")
          : t("transferSuggestion.detectedByAmount");

  return (
    <Popover>
      <PopoverTrigger asChild onClick={(e) => e.stopPropagation()}>
        <button type="button">
          <Badge variant="outline" className="border-dashed text-subtle">
            {label}
          </Badge>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 space-y-3" onClick={(e) => e.stopPropagation()}>
        <p className="text-sm text-ink">{detectionLabel}</p>
        <div className="flex gap-2">
          <Button size="sm" onClick={onConfirm}>
            {t("transferSuggestion.confirmShort")}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            {t("transferSuggestion.dismissShort")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
