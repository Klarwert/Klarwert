import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ThesariumMark } from "@/components/ThesariumMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { findRecoveryCode, startOver, unlock, type ProtectionStatus } from "@/lib/protection";
import { AutoBackupsDialog } from "./AutoBackupsDialog";
import { CodeInput } from "./CodeInput";

interface LockScreenProps {
  status: ProtectionStatus;
  /** Noch einmal nachsehen und weitermachen, sobald die Datenbank offen ist. */
  onRetry: () => Promise<void>;
}

/** Steht vor der App, solange Thesarium die Datenbank nicht öffnen darf oder kann. */
export function LockScreen({ status, onRetry }: LockScreenProps) {
  const { t } = useTranslation("schutz");
  const [codeWanted, setCodeWanted] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [confirmStartOver, setConfirmStartOver] = useState(false);
  const state = status.state === "ready" ? "locked" : status.state;
  const view = codeWanted ? "code" : state;

  return (
    <div className="flex h-screen overflow-y-auto bg-canvas p-6 text-ink">
      <main className="m-auto w-full max-w-[380px]">
        <ThesariumMark className="mx-auto size-14 rounded-[14px] shadow-raised" />
        <h1 className="mt-6 text-center text-[22px] font-semibold tracking-tight">{t(`screen.${view}.title`)}</h1>
        <p className="mx-auto mt-2 max-w-[340px] text-center text-sm leading-relaxed text-subtle">{t(`screen.${view}.text`)}</p>

        <div className="mt-6 space-y-3">
          {(view === "locked" || view === "code" || view === "needs_code") && (
            <UnlockForm key={view} mode={view === "locked" ? "password" : "code"} onUnlocked={onRetry} />
          )}
          {view === "unreadable" && (
            <Button className="w-full" onClick={() => setRestoring(true)}>
              {t("backups.open")}
            </Button>
          )}
          {(view === "unreadable" || view === "no_keychain") && (
            <Button variant={view === "unreadable" ? "outline" : "default"} className="w-full" onClick={() => void onRetry()}>
              {t("retry")}
            </Button>
          )}
        </div>

        <div className="mt-5 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
          {codeWanted && <TextButton onClick={() => setCodeWanted(false)}>{t("back")}</TextButton>}
          {(view === "locked" || view === "no_keychain") && <TextButton onClick={() => setCodeWanted(true)}>{t(view === "locked" ? "forgot" : "enterCode")}</TextButton>}
          {(view === "needs_code" || view === "unreadable") && <TextButton onClick={() => setConfirmStartOver(true)}>{t("startOver.button")}</TextButton>}
        </div>
        {status.detail && !codeWanted && <p className="mt-6 select-text break-words text-center text-xs text-subtle">{status.detail}</p>}
      </main>

      {restoring && <AutoBackupsDialog onClose={() => setRestoring(false)} />}
      <ConfirmDialog
        open={confirmStartOver}
        onOpenChange={setConfirmStartOver}
        title={t("startOver.title")}
        description={t("startOver.text")}
        confirmLabel={t("startOver.button")}
        cancelLabel={t("cancel")}
        onConfirm={() => void startOver().catch((e: unknown) => showErrorToast(errorText(e)))}
      />
    </div>
  );
}

function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
      {children}
    </button>
  );
}

function UnlockForm({ mode, onUnlocked }: { mode: "password" | "code"; onUnlocked: () => Promise<void> }) {
  const { t } = useTranslation("schutz");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function tryUnlock(value: string) {
    setBusy(true);
    setProblem(null);
    try {
      if ((await unlock(mode === "password" ? { password: value } : { code: value })) === "wrong") {
        setProblem(t(mode === "password" ? "wrongPassword" : "wrongCode"));
        if (mode === "password") setValue("");
      } else {
        await onUnlocked();
      }
    } catch (e) {
      setProblem(errorText(e));
    }
    setBusy(false);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void tryUnlock(value);
  };

  async function readFile(file: File) {
    // Das Blatt ist winzig. Alles Größere ist die falsche Datei.
    const code = file.size < 100_000 ? findRecoveryCode(await file.text()) : null;
    if (!code) {
      setProblem(t("code.notInFile"));
      return;
    }
    setValue(code);
    await tryUnlock(code);
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div>
        <Label htmlFor="unlock" className="sr-only">
          {t(mode === "password" ? "password" : "code.label")}
        </Label>
        {mode === "password" ? (
          <Input id="unlock" type="password" autoFocus autoComplete="off" placeholder={t("password")} className="h-11 text-center" value={value} aria-invalid={problem !== null} aria-describedby="unlock-problem" onChange={(e) => setValue(e.target.value)} />
        ) : (
          <CodeInput id="unlock" value={value} onChange={setValue} describedBy="unlock-problem" />
        )}
        <p id="unlock-problem" role="alert" className="mt-1.5 text-center text-xs text-negative empty:hidden">
          {problem}
        </p>
      </div>
      <Button type="submit" className="h-11 w-full" disabled={busy || value.trim() === ""}>
        {t(busy ? "unlocking" : "unlock")}
      </Button>
      {mode === "code" && (
        <>
          <Button type="button" variant="outline" className="h-11 w-full" disabled={busy} onClick={() => fileInput.current?.click()}>
            {t("code.fromFile")}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".txt,text/plain"
            className="hidden"
            aria-label={t("code.fromFile")}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void readFile(file);
            }}
          />
        </>
      )}
    </form>
  );
}
