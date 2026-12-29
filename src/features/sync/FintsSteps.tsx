import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bankCodeOf, findFintsBank } from "@/lib/providers/ways";
import type { PendingConnection } from "@/lib/sync/connect";
import { allowFintsLogin, FintsClient, type FintsBank } from "@/lib/sync/providers/fints";
import { toSyncError, type SyncError } from "@/lib/sync/types";
import { askForChoice, askForTan } from "@/stores/syncStore";
import { ErrorNote } from "./ErrorNote";

/** Bei diesen Banken heißt der Anmeldename anders oder ist nicht der aus dem Online-Banking. */
const USER_HINTS = ["ing", "consorsbank", "comdirect", "volksbank", "gls", "sparda", "psd"] as const;
const hintFor = (bank: FintsBank | null) => USER_HINTS.find((group) => group === bank?.group) ?? "other";

interface Props {
  /** Banken, die zur Auswahl passen, etwa alle Sparkassen */
  candidates: FintsBank[];
  /** Alle Banken: Wer sich in der Auswahl vertan hat, kommt mit seiner IBAN trotzdem ans Ziel. */
  banks: FintsBank[];
  onConnected: (pending: PendingConnection) => void;
}

/** Direkt bei der Bank anmelden, ohne Dienst dazwischen. */
export function FintsSteps({ candidates, banks, onConnected }: Props) {
  const { t } = useTranslation("sync");
  const only = candidates.length === 1 ? candidates[0] : null;
  const [place, setPlace] = useState("");
  const [user, setUser] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);
  const bank = only ?? findFintsBank(place, banks);

  async function connect(chosen: FintsBank) {
    setBusy(true);
    setError(null);
    try {
      const client = await FintsClient.login({ bankCode: chosen.code, user: user.trim() }, pin, askForTan, askForChoice);
      onConnected({ provider: "fints", name: chosen.name, config: { bank: chosen.name, bankCode: chosen.code }, validUntil: null, accounts: client.listAccounts(), client });
    } catch (e) {
      setError(toSyncError(e));
    } finally {
      setPin("");
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (bank) void connect(bank);
      }}
    >
      <p className="text-sm text-subtle">{t("fints.intro")}</p>
      {!only && (
        <div className="space-y-1.5">
          <Label htmlFor="fints-bank">{t("fints.bank")}</Label>
          <Input id="fints-bank" autoComplete="off" autoFocus value={place} placeholder="DE12 3456 7890 …" aria-describedby="fints-bank-hint" onChange={(e) => setPlace(e.target.value)} />
          <p id="fints-bank-hint" className="text-xs text-subtle" role="status">
            {bank ? t("fints.bankFound", { bank: bank.name }) : t(bankCodeOf(place) ? "fints.bankUnknown" : "fints.bankHint")}
          </p>
        </div>
      )}
      {bank && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="fints-user">{t("fints.user")}</Label>
            <Input id="fints-user" autoComplete="off" autoFocus={!!only} value={user} onChange={(e) => setUser(e.target.value)} />
            <p className="text-xs text-subtle">{t(`fints.userHint.${hintFor(bank)}`)}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fints-pin">{t("fints.pin")}</Label>
            <Input id="fints-pin" type="password" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} />
          </div>
          <p className="flex gap-2 rounded-control bg-fill px-3 py-2 text-xs leading-relaxed text-subtle">
            <LockKeyhole className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{t("fints.safety", { server: bank.server })}</span>
          </p>
        </>
      )}
      {error && <ErrorNote error={error} />}
      {error?.code === "pin_stopped" && (
        <Button type="button" variant="outline" size="sm" onClick={() => void allowFintsLogin().then(() => setError(null))}>
          {t("fints.unlock")}
        </Button>
      )}
      <Button type="submit" className="w-full" disabled={busy || !bank || !user.trim() || !pin || error?.code === "pin_stopped"}>
        {busy && <Loader2 className="animate-spin" />}
        {t("fints.connect")}
      </Button>
    </form>
  );
}
