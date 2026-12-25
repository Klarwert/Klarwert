import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSyncStore, type SyncPrompt as Prompt } from "@/stores/syncStore";

/** Fragt PIN und TAN für comdirect ab. Beides bleibt nur im Arbeitsspeicher. */
export function SyncPrompt() {
  const prompt = useSyncStore((s) => s.prompt);
  return prompt ? <PromptDialog key={prompt.kind === "pin" ? "pin" : prompt.challenge.type} prompt={prompt} /> : null;
}

function PromptDialog({ prompt }: { prompt: Prompt }) {
  const { t } = useTranslation(["sync", "app"]);
  const [value, setValue] = useState("");
  const text = prompt.kind === "pin" ? "pin" : prompt.challenge.type;

  return (
    <Dialog open onOpenChange={(open) => !open && prompt.resolve(null)}>
      <DialogContent className="max-w-[420px]">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) prompt.resolve(value.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{t(`prompt.${text}.title`)}</DialogTitle>
            <DialogDescription>{t(`prompt.${text}.description`)}</DialogDescription>
          </DialogHeader>

          {prompt.kind === "tan" && prompt.challenge.type === "photo" && prompt.challenge.challenge && (
            <img
              src={`data:image/png;base64,${prompt.challenge.challenge}`}
              alt={t("prompt.photo.imageAlt")}
              className="mx-auto size-56 rounded-control bg-white p-2"
            />
          )}

          {text === "push" ? (
            <div className="flex items-center justify-center gap-2 py-4 text-sm text-subtle" role="status">
              <Loader2 className="size-4 animate-spin" />
              {t("prompt.push.waiting")}
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="sync-prompt">{t(`prompt.${text}.label`)}</Label>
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
            {text !== "push" && (
              <Button type="submit" disabled={!value.trim()}>
                {t("prompt.continue")}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
