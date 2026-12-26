import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PendingConnection } from "@/lib/sync/connect";
import { ComdirectClient, resetOpenTans } from "@/lib/sync/providers/comdirect";
import { SyncError, toSyncError } from "@/lib/sync/types";
import { getVaultOverview, saveComdirect, type ComdirectAccess } from "@/lib/sync/vault";
import { askForTan } from "@/stores/syncStore";
import { ErrorNote } from "./ErrorNote";
import { Step, Steps } from "./Steps";

const LOGIN_URL = "https://kunde.comdirect.de/";
const EMPTY: ComdirectAccess = { clientId: "", clientSecret: "", username: "" };

export function ComdirectSteps({ onConnected }: { onConnected: (pending: PendingConnection) => void }) {
  const { t } = useTranslation("sync");
  const [form, setForm] = useState<ComdirectAccess>(EMPTY);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);
  /** Der Entwicklerzugang ist einmalig. Wer ihn hier schon hinterlegt hat, braucht nur noch die PIN. */
  const [known, setKnown] = useState<{ usernameEnd: string } | null | undefined>(undefined);

  useEffect(() => {
    void getVaultOverview()
      .then((vault) => setKnown(vault.comdirect))
      .catch(() => setKnown(null));
  }, []);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const access = known ? undefined : { clientId: form.clientId.trim(), clientSecret: form.clientSecret.trim(), username: form.username.trim() };
      const client = await ComdirectClient.login(pin, askForTan, access);
      const accounts = await client.listAccounts();
      if (accounts.length === 0) throw new SyncError("no_accounts");
      if (access) await saveComdirect(access);
      onConnected({ provider: "comdirect", name: "comdirect", config: {}, validUntil: null, accounts, client });
    } catch (e) {
      setError(toSyncError(e));
    } finally {
      setPin("");
      setBusy(false);
    }
  }

  const field = (key: keyof ComdirectAccess, type = "text") => (
    <div className="space-y-1.5">
      <Label htmlFor={`cd-${key}`}>{t(`comdirect.${key}`)}</Label>
      <Input id={`cd-${key}`} type={type} autoComplete="off" value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
    </div>
  );
  const login = (
    <>
      {known ? <p className="text-sm text-subtle">{t("comdirect.known", { end: known.usernameEnd })}</p> : field("username")}
      <div className="space-y-1.5">
        <Label htmlFor="cd-pin">{t("comdirect.pin")}</Label>
        <Input id="cd-pin" type="password" autoComplete="off" autoFocus={!!known} value={pin} onChange={(e) => setPin(e.target.value)} />
        <p className="text-xs text-subtle">{t("comdirect.pinHint")}</p>
      </div>
    </>
  );

  if (known === undefined) return null;
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      {known ? (
        <>
          {login}
          <button type="button" className="text-xs text-subtle underline" onClick={() => setKnown(null)}>
            {t("comdirect.changeAccess")}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-subtle">{t("comdirect.intro")}</p>
          <Steps>
            <Step number={1} title={t("comdirect.activate.title")}>
              <ul className="list-disc space-y-1.5 pl-4 text-sm text-subtle marker:text-subtle/60">
                <li>{t("comdirect.activate.web")}</li>
                <li>{t("comdirect.activate.path")}</li>
                <li>{t("comdirect.activate.toggle")}</li>
              </ul>
              <Button type="button" variant="outline" size="sm" onClick={() => void openUrl(LOGIN_URL)}>
                <ExternalLink />
                {t("comdirect.activate.open")}
              </Button>
            </Step>
            <Step number={2} title={t("comdirect.copy.title")}>
              {field("clientId")}
              {field("clientSecret", "password")}
              <p className="text-xs text-subtle">{t("comdirect.copy.hint")}</p>
            </Step>
            <Step number={3} title={t("comdirect.login.title")}>{login}</Step>
          </Steps>
        </>
      )}
      {error && <ErrorNote error={error} />}
      {error?.code === "tan_locked" && (
        <Button type="button" variant="outline" size="sm" onClick={() => void resetOpenTans().then(() => setError(null))}>
          {t("comdirect.unlock")}
        </Button>
      )}
      <Button type="submit" className="w-full" disabled={busy || !pin || (!known && Object.values(form).some((value) => !value.trim()))}>
        {busy && <Loader2 className="animate-spin" />}
        {t("comdirect.connect")}
      </Button>
    </form>
  );
}
