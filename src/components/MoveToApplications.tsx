import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { moveToApplications, mustMoveToApplications } from "@/lib/updater";

/** Fragt auf dem Mac nach, wenn Thesarium direkt aus dem Installationsfenster gestartet wurde. */
export function MoveToApplications() {
  const { t } = useTranslation("app");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    mustMoveToApplications().then(setOpen, () => undefined);
  }, []);

  async function move() {
    setBusy(true);
    try {
      await moveToApplications();
    } catch (e) {
      showErrorToast(t("move.failed", { error: errorText(e) }));
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent className="max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t("move.title")}</DialogTitle>
          <DialogDescription>{t("move.text")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
            {t("move.later")}
          </Button>
          <Button disabled={busy} onClick={() => void move()}>
            {t(busy ? "start.busy" : "move.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
