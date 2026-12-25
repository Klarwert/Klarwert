import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PendingConnection } from "@/lib/sync/connect";
import { ComdirectClient, resetOpenTans, type ComdirectCredentials } from "@/lib/sync/providers/comdirect";
import { SyncError, toSyncError } from "@/lib/sync/types";
import { readVault, updateVault } from "@/lib/sync/vault";
import { askForTan } from "@/stores/syncStore";
import { ErrorNote } from "./ErrorNote";

const FIELDS = ["clientId", "clientSecret", "username"] as const;

export function ComdirectSteps({ onConnected }: { onConnected: (pending: PendingConnection) => void }) {
  const { t } = useTranslation("sync");
  const [form, setForm] = useState<ComdirectCredentials>({ clientId: "", clientSecret: "", username: "" });
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);

  useEffect(() => {
    void readVault()
      .then((vault) => vault.comdirect && setForm(vault.comdirect))
      .catch(() => undefined);
  }, []);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const credentials = { clientId: form.clientId.trim(), clientSecret: form.clientSecret.trim(), username: form.username.trim() };
      const client = await ComdirectClient.login(credentials, pin, askForTan);
      const accounts = await client.listAccounts();
      if (accounts.length === 0) throw new SyncError("no_accounts");
      await updateVault((vault) => ({ ...vault, comdirect: credentials }));
      onConnected({ provider: "comdirect", name: "comdirect", config: {}, validUntil: null, accounts, client });
    } catch (e) {
      setError(toSyncError(e));
    } finally {
      setPin("");
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <p className="text-sm text-subtle">{t("comdirect.intro")}</p>
      {FIELDS.map((field) => (
        <div key={field} className="space-y-1.5">
          <Label htmlFor={`cd-${field}`}>{t(`comdirect.${field}`)}</Label>
          <Input
            id={`cd-${field}`}
            type={field === "clientSecret" ? "password" : "text"}
            autoComplete="off"
            value={form[field]}
            onChange={(e) => setForm((f) => ({ ...f, [field]: e.target.value }))}
          />
        </div>
      ))}
      <div className="space-y-1.5">
        <Label htmlFor="cd-pin">{t("comdirect.pin")}</Label>
        <Input id="cd-pin" type="password" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} />
        <p className="text-xs text-subtle">{t("comdirect.pinHint")}</p>
      </div>
      {error && <ErrorNote error={error} />}
      {error?.code === "tan_locked" && (
        <Button type="button" variant="outline" size="sm" onClick={() => void resetOpenTans().then(() => setError(null))}>
          {t("comdirect.unlock")}
        </Button>
      )}
      <Button type="submit" className="w-full" disabled={busy || !pin || FIELDS.some((f) => !form[f].trim())}>
        {busy && <Loader2 className="animate-spin" />}
        {t("comdirect.connect")}
      </Button>
    </form>
  );
}
