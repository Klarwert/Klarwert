import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MIN_PASSWORD_LENGTH } from "@/lib/backupCrypto";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { setAppPassword } from "@/lib/protection";
import { useProtectionStore } from "@/stores/protectionStore";

export type PasswordAction = "set" | "change" | "remove";

/** App-Passwort festlegen, ändern oder abschalten. */
export function PasswordDialog({ action, onClose }: { action: PasswordAction; onClose: () => void }) {
  const { t } = useTranslation("schutz");
  const refresh = useProtectionStore((s) => s.refresh);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeated, setRepeated] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);

  const problem =
    action === "remove" || next === "" ? null : next.length < MIN_PASSWORD_LENGTH ? t("lock.short", { count: MIN_PASSWORD_LENGTH }) : repeated !== "" && next !== repeated ? t("lock.differs") : null;
  const complete = (action === "set" || current !== "") && (action === "remove" || (next !== "" && next === repeated && !problem));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (await setAppPassword(action === "set" ? null : current, action === "remove" ? null : next)) {
        await refresh();
        toast.success(t(`lock.done.${action}`));
        onClose();
        return;
      }
      setWrong(true);
      setCurrent("");
    } catch (e) {
      showErrorToast(errorText(e));
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[420px]">
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <DialogHeader>
            <DialogTitle>{t(`lock.title.${action}`)}</DialogTitle>
            <DialogDescription>{t(`lock.text.${action}`)}</DialogDescription>
          </DialogHeader>
          {action !== "set" && (
            <div className="space-y-1.5">
              <Label htmlFor="password-current">{t("lock.current")}</Label>
              <Input id="password-current" type="password" autoFocus autoComplete="off" value={current} onChange={(e) => setCurrent(e.target.value)} />
              {wrong && <p role="alert" className="text-xs text-negative">{t("wrongPassword")}</p>}
            </div>
          )}
          {action !== "remove" && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="password-new">{t("lock.new")}</Label>
                <Input id="password-new" type="password" autoFocus={action === "set"} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password-repeat">{t("lock.repeat")}</Label>
                <Input id="password-repeat" type="password" autoComplete="new-password" value={repeated} onChange={(e) => setRepeated(e.target.value)} />
                <p className="text-xs text-subtle">{problem ?? t("lock.tip")}</p>
              </div>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={busy || !complete}>
              {t(`lock.confirm.${action}`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
