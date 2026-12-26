import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PendingConnection } from "@/lib/sync/connect";
import { FintsClient, type FintsBank } from "@/lib/sync/providers/fints";
import { SyncError, toSyncError } from "@/lib/sync/types";
import { askForChoice, askForTan } from "@/stores/syncStore";
import { ErrorNote } from "./ErrorNote";

/** Direkt bei der Bank anmelden, ohne Dienst dazwischen. Erscheint erst mit Registriernummer. */
export function FintsSteps({ bank, onConnected }: { bank: FintsBank; onConnected: (pending: PendingConnection) => void }) {
  const { t } = useTranslation("sync");
  const [user, setUser] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const client = await FintsClient.login({ bankCode: bank.code, user: user.trim() }, pin, askForTan, askForChoice);
      const accounts = client.listAccounts();
      if (accounts.length === 0) {
        await client.logout();
        throw new SyncError("no_accounts");
      }
      onConnected({ provider: "fints", name: bank.name, config: { bank: bank.name }, validUntil: null, accounts, client });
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
        void connect();
      }}
    >
      <p className="text-sm text-subtle">{t("fints.intro", { bank: bank.name })}</p>
      <div className="space-y-1.5">
        <Label htmlFor="fints-user">{t("fints.user")}</Label>
        <Input id="fints-user" autoComplete="off" autoFocus value={user} onChange={(e) => setUser(e.target.value)} />
        <p className="text-xs text-subtle">{t("fints.userHint")}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="fints-pin">{t("fints.pin")}</Label>
        <Input id="fints-pin" type="password" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} />
        <p className="text-xs text-subtle">{t("fints.pinHint")}</p>
      </div>
      {error && <ErrorNote error={error} />}
      <Button type="submit" className="w-full" disabled={busy || !user.trim() || !pin}>
        {busy && <Loader2 className="animate-spin" />}
        {t("fints.connect")}
      </Button>
    </form>
  );
}
