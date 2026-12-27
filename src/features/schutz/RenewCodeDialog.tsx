import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorText } from "@/lib/errors";
import { renewRecoveryCode } from "@/lib/protection";
import { useProtectionStore } from "@/stores/protectionStore";

/** Neuer Wiederherstellungscode. Klappt es, lädt Thesarium neu und zeigt ihn. */
export function RenewCodeDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("schutz");
  const needsPassword = useProtectionStore((s) => s.status?.place === "password");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (await renewRecoveryCode(needsPassword ? password : null)) return;
      setWrong(true);
      setPassword("");
    } catch (e) {
      setFailure(errorText(e));
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && failure === null && onClose()}>
      <DialogContent className="max-w-[440px]">
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <DialogHeader>
            <DialogTitle>{t("renew.title")}</DialogTitle>
            <DialogDescription>{t("renew.text")}</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-subtle">{t("renew.copies")}</p>
          {needsPassword && failure === null && (
            <div className="space-y-1.5">
              <Label htmlFor="renew-password">{t("password")}</Label>
              <Input
                id="renew-password"
                type="password"
                autoFocus
                autoComplete="off"
                disabled={busy}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setWrong(false);
                }}
              />
              {wrong && <p role="alert" className="text-xs text-negative">{t("wrongPassword")}</p>}
            </div>
          )}
          {failure !== null && <p role="alert" className="break-words rounded-control bg-negative/10 px-3 py-2 text-sm text-ink">{t("renew.failed", { error: failure })}</p>}
          <DialogFooter>
            {failure !== null ? (
              // Die Datenbank ist jetzt geschlossen, erst nach dem Neuladen geht es weiter.
              <Button type="button" onClick={() => window.location.reload()}>
                {t("renew.reload")}
              </Button>
            ) : (
              <>
                <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                  {t("cancel")}
                </Button>
                <Button type="submit" disabled={busy || (needsPassword && password === "")}>
                  {busy && <Loader2 className="animate-spin" />}
                  {t(busy ? "renew.busy" : "renew.confirm")}
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
