import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { Copy, Download, Printer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { getRecoveryCode } from "@/lib/protection";
import { useProtectionStore } from "@/stores/protectionStore";
import { useConfirmRecoveryCode, useRecoveryCodeNoted } from "./useRecoveryCode";

const LAST = 4;

/** Zeigt den Code, bietet Wege zum Ablegen und prüft beim ersten Mal, ob er wirklich angekommen ist. */
export function RecoveryCodeSteps({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation("schutz");
  const needsPassword = useProtectionStore((s) => s.status?.place === "password");
  const noted = useRecoveryCodeNoted();
  const [code, setCode] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!needsPassword) getRecoveryCode(null).then(setCode, (e: unknown) => showErrorToast(errorText(e)));
  }, [needsPassword]);

  if (code === null) return needsPassword ? <PasswordForm onCode={setCode} /> : null;
  if (checking) return <CheckForm code={code} onBack={() => setChecking(false)} onDone={onDone} />;
  return (
    <div className="space-y-4">
      <p className="grid select-text grid-cols-4 gap-x-2 gap-y-3 rounded-card bg-fill px-4 py-5 text-center font-mono text-[17px] font-medium tracking-wider text-ink" aria-label={code}>
        {code.split("-").map((group, i) => (
          <span key={i}>{group}</span>
        ))}
      </p>
      <KeepButtons code={code} />
      <p className="text-xs leading-relaxed text-subtle">{t("code.where")}</p>
      <Button className="h-11 w-full" onClick={noted ? onDone : () => setChecking(true)}>
        {t(noted ? "code.close" : "code.next")}
      </Button>
    </div>
  );
}

function KeepButtons({ code }: { code: string }) {
  const { t } = useTranslation("schutz");

  async function attempt(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (e) {
      showErrorToast(errorText(e));
    }
  }

  const copy = () =>
    attempt(async () => {
      await navigator.clipboard.writeText(code);
      toast.success(t("code.copied"));
    });

  const saveFile = () =>
    attempt(async () => {
      const path = await save({ defaultPath: t("code.fileName"), filters: [{ name: "Text", extensions: ["txt"] }] });
      if (!path) return;
      await writeTextFile(path, t("code.fileText", { code }));
      toast.success(t("code.saved"));
    });

  return (
    <div className="grid grid-cols-3 gap-2">
      <Button variant="outline" size="sm" onClick={() => window.print()}>
        <Printer />
        {t("code.print")}
      </Button>
      <Button variant="outline" size="sm" onClick={() => void saveFile()}>
        <Download />
        {t("code.save")}
      </Button>
      <Button variant="outline" size="sm" onClick={() => void copy()}>
        <Copy />
        {t("code.copy")}
      </Button>
      {/* Neben der App, denn gedruckt wird nur dieses Blatt (siehe index.css). */}
      {createPortal(<pre className="print-sheet">{t("code.fileText", { code })}</pre>, document.body)}
    </div>
  );
}

/** Wer die letzten Zeichen vom Zettel ablesen kann, hat ihn. */
function CheckForm({ code, onBack, onDone }: { code: string; onBack: () => void; onDone: () => void }) {
  const { t } = useTranslation("schutz");
  const confirm = useConfirmRecoveryCode();
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const typed = value.replace(/[\s-]/g, "").toUpperCase();
    if (typed.length < LAST || !code.replace(/-/g, "").endsWith(typed)) {
      setWrong(true);
      // Der nächste Versuch ersetzt den falschen, statt sich anzuhängen.
      input.current?.focus();
      input.current?.select();
      return;
    }
    try {
      await confirm();
      onDone();
    } catch (e) {
      showErrorToast(errorText(e));
    }
  }

  return (
    <form className="space-y-4" onSubmit={(e) => void submit(e)}>
      <div className="space-y-1.5">
        <Label htmlFor="code-check">{t("code.checkLabel")}</Label>
        <Input
          ref={input}
          id="code-check"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          className="h-11 text-center font-mono uppercase tracking-[0.3em]"
          value={value}
          aria-invalid={wrong}
          aria-describedby="code-check-problem"
          onChange={(e) => {
            setValue(e.target.value);
            setWrong(false);
          }}
        />
        <p id="code-check-problem" role="alert" className="text-xs text-negative empty:hidden">
          {wrong && t("code.checkWrong")}
        </p>
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={onBack}>
          {t("code.showAgain")}
        </Button>
        <Button type="submit" className="h-11 flex-1" disabled={value.trim() === ""}>
          {t("code.finish")}
        </Button>
      </div>
    </form>
  );
}

function PasswordForm({ onCode }: { onCode: (code: string | null) => void }) {
  const { t } = useTranslation("schutz");
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);

  async function reveal(event: FormEvent) {
    event.preventDefault();
    try {
      const found = await getRecoveryCode(password);
      setWrong(found === null);
      onCode(found);
    } catch (e) {
      showErrorToast(errorText(e));
    }
  }

  return (
    <form className="space-y-4" onSubmit={(e) => void reveal(e)}>
      <div className="space-y-1.5">
        <Label htmlFor="code-password">{t("password")}</Label>
        <Input id="code-password" type="password" autoFocus autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
        {wrong && <p role="alert" className="text-xs text-negative">{t("wrongPassword")}</p>}
      </div>
      <Button type="submit" className="h-11 w-full" disabled={password === ""}>
        {t("code.show")}
      </Button>
    </form>
  );
}
