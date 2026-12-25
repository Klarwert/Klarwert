import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RecoveryCodeSteps } from "./RecoveryCodeSteps";

/** Den Code später noch einmal ansehen (Einstellungen → Sicherheit). */
export function RecoveryCodeDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("schutz");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{t("code.label")}</DialogTitle>
          <DialogDescription>{t("code.explain")}</DialogDescription>
        </DialogHeader>
        <RecoveryCodeSteps onDone={onClose} />
      </DialogContent>
    </Dialog>
  );
}
