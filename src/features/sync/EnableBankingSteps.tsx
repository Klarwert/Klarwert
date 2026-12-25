import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, FileKey, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PendingConnection } from "@/lib/sync/connect";
import { openBankLogin } from "@/lib/sync/native";
import {
  appIdFromFileName,
  EnableBankingClient,
  ENABLE_BANKING_REDIRECT_URL,
  ENABLE_BANKING_SIGNUP_URL,
  type EnableBankingBank,
  type EnableBankingCredentials,
} from "@/lib/sync/providers/enableBanking";
import { SyncError, toSyncError } from "@/lib/sync/types";
import { readVault, updateVault } from "@/lib/sync/vault";
import { CopyField } from "./CopyField";
import { ErrorNote } from "./ErrorNote";

interface Props {
  /** Name der gewünschten Bank wie bei Enable Banking, z. B. "DKB". Leer = aus der Liste wählen */
  bankName: string | null;
  onConnected: (pending: PendingConnection) => void;
}

export function EnableBankingSteps({ bankName, onConnected }: Props) {
  const [credentials, setCredentials] = useState<EnableBankingCredentials | null | undefined>(undefined);

  useEffect(() => {
    void readVault()
      .then((vault) => setCredentials(vault.enableBanking ?? null))
      .catch(() => setCredentials(null));
  }, []);

  if (credentials === undefined) return null;
  if (credentials === null) return <Setup onReady={setCredentials} />;
  return <BankLogin credentials={credentials} bankName={bankName} onConnected={onConnected} onResetSetup={() => setCredentials(null)} />;
}

function Step({ number, title, children }: { number: number; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs text-on-brand">{number}</span>
      <div className="min-w-0 flex-1 space-y-2 pt-0.5">
        <p className="text-sm text-ink">{title}</p>
        {children}
      </div>
    </li>
  );
}

/** Einmalige Einrichtung. Klarwert hat keinen Server, deshalb legt jeder seinen eigenen kostenlosen Zugang an. */
function Setup({ onReady }: { onReady: (credentials: EnableBankingCredentials) => void }) {
  const { t } = useTranslation("sync");
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; pem: string } | null>(null);
  const [appId, setAppId] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);

  async function handleFile(selected: File | undefined) {
    if (!selected) return;
    setError(null);
    setFile({ name: selected.name, pem: await selected.text() });
    setAppId(appIdFromFileName(selected.name) ?? "");
  }

  async function check() {
    if (!file) return;
    setChecking(true);
    setError(null);
    try {
      const candidate = { appId: appId.trim(), privateKeyPem: file.pem, redirectUrl: ENABLE_BANKING_REDIRECT_URL };
      const application = await new EnableBankingClient(candidate).getApplication();
      if (!application.active) throw new SyncError("app_inactive");
      const redirectUrl = application.redirect_urls.find((url) => url.startsWith("https://")) ?? ENABLE_BANKING_REDIRECT_URL;
      const credentials = { ...candidate, redirectUrl };
      await updateVault((vault) => ({ ...vault, enableBanking: credentials }));
      onReady(credentials);
    } catch (e) {
      setError(toSyncError(e));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-subtle">{t("enableBanking.setup.intro")}</p>
      <ol className="space-y-5">
        <Step number={1} title={t("enableBanking.setup.step1")}>
          <Button type="button" variant="outline" size="sm" onClick={() => void openUrl(ENABLE_BANKING_SIGNUP_URL)}>
            <ExternalLink />
            {t("enableBanking.setup.open")}
          </Button>
        </Step>
        <Step number={2} title={t("enableBanking.setup.step2")}>
          <CopyField value={ENABLE_BANKING_REDIRECT_URL} />
        </Step>
        <Step number={3} title={t("enableBanking.setup.step3")} />
        <Step number={4} title={t("enableBanking.setup.step4")}>
          <input
            ref={fileInput}
            type="file"
            accept=".pem"
            className="hidden"
            data-testid="pem-file"
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
            <FileKey />
            {file ? file.name : t("enableBanking.setup.chooseFile")}
          </Button>
          {file && !appIdFromFileName(file.name) && (
            <div className="space-y-1.5">
              <Label htmlFor="eb-app-id">{t("enableBanking.setup.appId")}</Label>
              <Input id="eb-app-id" value={appId} onChange={(e) => setAppId(e.target.value)} className="font-mono text-xs" />
            </div>
          )}
        </Step>
      </ol>
      <p className="text-xs text-subtle">{t("enableBanking.setup.storage")}</p>
      {error && <ErrorNote error={error} />}
      <Button className="w-full" disabled={!file || !appId.trim() || checking} onClick={() => void check()}>
        {checking && <Loader2 className="animate-spin" />}
        {t("enableBanking.setup.check")}
      </Button>
    </div>
  );
}

interface BankLoginProps extends Props {
  credentials: EnableBankingCredentials;
  onResetSetup: () => void;
}

function BankLogin({ credentials, bankName, onConnected, onResetSetup }: BankLoginProps) {
  const { t } = useTranslation("sync");
  const [banks, setBanks] = useState<EnableBankingBank[] | null>(null);
  const [search, setSearch] = useState("");
  const [bank, setBank] = useState<EnableBankingBank | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);
  /** Anmeldung im normalen Browser: der Nutzer fügt die Adresse ein, auf der er am Ende landet. */
  const [browserLogin, setBrowserLogin] = useState<{ state: string } | null>(null);
  const [redirected, setRedirected] = useState("");

  useEffect(() => {
    let active = true;
    new EnableBankingClient(credentials)
      .listBanks()
      .then((list) => {
        if (!active) return;
        setBanks(list);
        setBank(list.find((b) => b.name.toLowerCase() === bankName?.toLowerCase()) ?? null);
      })
      .catch((e) => active && setError(toSyncError(e)));
    return () => {
      active = false;
    };
  }, [credentials, bankName]);

  async function finish(url: string, state: string, selected: EnableBankingBank) {
    const session = await new EnableBankingClient(credentials).finishLogin(url, state);
    if (session.accounts.length === 0) throw new SyncError("no_accounts");
    onConnected({
      provider: "enable_banking",
      name: selected.name,
      config: { bank: selected.name, country: selected.country },
      validUntil: session.validUntil,
      accounts: session.accounts,
      sessionId: session.sessionId,
    });
  }

  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(toSyncError(e));
    } finally {
      setBusy(false);
    }
  }

  const loginInWindow = (selected: EnableBankingBank) =>
    attempt(async () => {
      const { url, state } = await new EnableBankingClient(credentials).startLogin(selected);
      const redirect = await openBankLogin(url, credentials.redirectUrl, t("enableBanking.login.windowTitle", { bank: selected.name }));
      if (!redirect) throw new SyncError("login_cancelled");
      await finish(redirect, state, selected);
    });

  const loginInBrowser = (selected: EnableBankingBank) =>
    attempt(async () => {
      const { url, state } = await new EnableBankingClient(credentials).startLogin(selected);
      setBrowserLogin({ state });
      await openUrl(url);
    });

  if (!banks) {
    return error ? (
      <div className="space-y-3">
        <ErrorNote error={error} />
        <Button variant="outline" size="sm" onClick={onResetSetup}>
          {t("enableBanking.login.redoSetup")}
        </Button>
      </div>
    ) : (
      <p className="flex items-center gap-2 py-6 text-sm text-subtle" role="status">
        <Loader2 className="size-4 animate-spin" />
        {t("enableBanking.login.loadingBanks")}
      </p>
    );
  }

  if (!bank) {
    const query = search.trim().toLowerCase();
    const found = banks.filter((b) => b.name.toLowerCase().includes(query));
    return (
      <div className="space-y-3">
        {bankName && <p className="text-sm text-subtle">{t("enableBanking.login.notFound", { bank: bankName })}</p>}
        <Input
          value={search}
          autoFocus
          aria-label={t("enableBanking.login.search")}
          placeholder={t("enableBanking.login.search")}
          onChange={(e) => setSearch(e.target.value)}
        />
        <ul className="max-h-72 overflow-y-auto rounded-control border border-border">
          {found.map((b) => (
            <li key={b.name} className="border-b border-border/60 last:border-0">
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-accent" onClick={() => setBank(b)}>
                {b.name}
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="px-3 py-4 text-sm text-subtle">{t("enableBanking.login.noMatch")}</li>}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink">{t("enableBanking.login.description", { bank: bank.name })}</p>
      {error && <ErrorNote error={error} />}
      {browserLogin ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(() => finish(redirected, browserLogin.state, bank));
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="eb-redirect">{t("enableBanking.login.pasteLabel")}</Label>
            <Input id="eb-redirect" value={redirected} onChange={(e) => setRedirected(e.target.value)} className="font-mono text-xs" />
            <p className="text-xs text-subtle">{t("enableBanking.login.pasteHint")}</p>
          </div>
          <Button type="submit" className="w-full" disabled={busy || !redirected.trim()}>
            {busy && <Loader2 className="animate-spin" />}
            {t("enableBanking.login.finish")}
          </Button>
        </form>
      ) : (
        <Button className="w-full" disabled={busy} onClick={() => void loginInWindow(bank)}>
          {busy && <Loader2 className="animate-spin" />}
          {busy ? t("enableBanking.login.waiting") : t("enableBanking.login.start", { bank: bank.name })}
        </Button>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {!browserLogin && (
          <button type="button" className="text-subtle underline" disabled={busy} onClick={() => void loginInBrowser(bank)}>
            {t("enableBanking.login.useBrowser")}
          </button>
        )}
        <button type="button" className="text-subtle underline" disabled={busy} onClick={() => setBank(null)}>
          {t("enableBanking.login.otherBank")}
        </button>
      </div>
    </div>
  );
}
