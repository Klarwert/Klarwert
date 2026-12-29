import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSyncStore, type SyncPrompt as Prompt } from "@/stores/syncStore";

type InputPrompt = Exclude<Prompt, { kind: "choice" }>;

/** Fragt PIN, TAN und TAN-Verfahren ab. PIN und TAN bleiben nur im Arbeitsspeicher. */
export function SyncPrompt() {
  const prompt = useSyncStore((s) => s.prompt);
  if (!prompt) return null;
  if (prompt.kind === "choice") return <ChoiceDialog prompt={prompt} />;
  return <InputDialog key={prompt.kind === "pin" ? "pin" : prompt.challenge.type} prompt={prompt} />;
}

function ChoiceDialog({ prompt }: { prompt: Extract<Prompt, { kind: "choice" }> }) {
  const { t } = useTranslation("sync");
  return (
    <Dialog open onOpenChange={(open) => !open && prompt.resolve(null)}>
      <DialogContent className="max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t(`prompt.${prompt.what}.title`)}</DialogTitle>
          <DialogDescription>{t(`prompt.${prompt.what}.description`)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {prompt.choices.map((choice) => (
            <Button key={choice.id} type="button" variant="outline" className="w-full justify-start" onClick={() => prompt.resolve(choice.id)}>
              {choice.name}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function InputDialog({ prompt }: { prompt: InputPrompt }) {
  const { t } = useTranslation(["sync", "app"]);
  const [value, setValue] = useState("");
  const challenge = prompt.kind === "tan" ? prompt.challenge : null;
  const inApp = challenge?.type === "push" || challenge?.type === "bankApp";
  const confirm = challenge?.confirm === true;
  const image = challenge?.type === "photo" || challenge?.type === "bankTan" ? challenge.challenge : null;
  const type = challenge?.type ?? "pin";

  return (
    <Dialog open onOpenChange={(open) => !open && prompt.resolve(null)}>
      <DialogContent className="max-w-[420px]">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (confirm || value.trim()) prompt.resolve(value.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{prompt.kind === "pin" ? t("prompt.pin.title", { bank: prompt.bank }) : t(`prompt.${prompt.challenge.type}.title`)}</DialogTitle>
            <DialogDescription className="whitespace-pre-line">{challenge?.text || t(`prompt.${type}.description`)}</DialogDescription>
          </DialogHeader>

          {image && <img src={`data:image/png;base64,${image}`} alt={t("prompt.photo.imageAlt")} className="mx-auto size-56 rounded-control bg-white p-2" />}

          {confirm ? null : inApp ? (
            <div className="flex items-center justify-center gap-2 py-4 text-sm text-subtle" role="status">
              <Loader2 className="size-4 animate-spin" />
              {t("prompt.push.waiting")}
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="sync-prompt">{t(prompt.kind === "pin" ? "prompt.pin.label" : "prompt.app.label")}</Label>
              <Input
                id="sync-prompt"
                type={prompt.kind === "pin" ? "password" : "text"}
                autoComplete="off"
                autoFocus
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => prompt.resolve(null)}>
              {t("app:common.cancel")}
            </Button>
            {(!inApp || confirm) && (
              <Button type="submit" disabled={!confirm && !value.trim()}>
                {t(confirm ? "prompt.bankApp.confirm" : "prompt.continue")}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
