import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CircleCheck, ExternalLink, FileKey, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listBankConnections } from "@/db/repositories/bankConnections";
import type { PendingConnection } from "@/lib/sync/connect";
import { closeBankLogin, openBankLogin, openBankPage, pickKeyFile, trashKeyFile } from "@/lib/sync/native";
import {
  appIdFromFileName,
  confirmsInApp,
  consentDays,
  EnableBankingClient,
  ENABLE_BANKING_PRIVACY_URL,
  ENABLE_BANKING_REDIRECT_URL,
  ENABLE_BANKING_SIGNUP_URL,
  ENABLE_BANKING_TERMS_URL,
  readLoginCode,
  type EnableBankingBank,
} from "@/lib/sync/providers/enableBanking";
import { SyncError, toSyncError } from "@/lib/sync/types";
import { getVaultOverview, saveEnableBanking } from "@/lib/sync/vault";
import { CopyField } from "./CopyField";
import { ErrorNote } from "./ErrorNote";
import { Step, Steps } from "./Steps";

interface Props {
  /** Name der gewünschten Bank wie bei Enable Banking, z. B. "DKB". Leer = aus der Liste wählen */
  bankName: string | null;
  /** Die Verbindung gibt es schon, nur die Freigabe läuft ab. */
  renewing?: boolean;
  onConnected: (pending: PendingConnection) => void;
}

const bankKey = (name: string) => name.toLowerCase();

/** Banken, von denen schon einmal Konten ankamen. Die Schnittstelle selbst nennt die freigeschalteten Banken nicht. */
async function listUnlockedBanks(): Promise<string[]> {
  return (await listBankConnections()).filter((c) => c.provider === "enable_banking").map((c) => bankKey(c.name));
}

export function EnableBankingSteps({ bankName, renewing = false, onConnected }: Props) {
  /** Rücksprungadresse des hinterlegten Zugangs, null ohne Zugang */
  const [redirectUrl, setRedirectUrl] = useState<string | null | undefined>(undefined);
  const [unlocked, setUnlocked] = useState<string[]>([]);

  useEffect(() => {
    void Promise.all([getVaultOverview(), listUnlockedBanks()])
      .then(([vault, banks]) => {
        setUnlocked(banks);
        setRedirectUrl(vault.enableBanking?.redirectUrl ?? null);
      })
      .catch(() => setRedirectUrl(null));
  }, []);

  if (redirectUrl === undefined) return null;
  if (redirectUrl === null) {
    return (
      <Setup
        bankName={bankName}
        onReady={(url) => {
          // Zur Einrichtung gehört, diese Bank freizuschalten.
          if (bankName) setUnlocked((banks) => [...banks, bankKey(bankName)]);
          setRedirectUrl(url);
        }}
      />
    );
  }
  return (
    <BankLogin
      redirectUrl={redirectUrl}
      bankName={bankName}
      renewing={renewing}
      initiallyUnlocked={unlocked}
      onConnected={onConnected}
      onResetSetup={() => setRedirectUrl(null)}
    />
  );
}

/** Ein Feld im fremden Formular: links seine Beschriftung, darunter, was hineingehört. */
function FormField({ label, hint, value }: { label: string; hint?: string; value?: string }) {
  return (
    <li className="space-y-1.5 border-t border-border/60 py-2.5 first:border-0 first:pt-0 last:pb-0">
      <p className="text-xs font-semibold text-ink" lang="en">
        {label}
      </p>
      {hint && <p className="text-xs text-subtle">{hint}</p>}
      {value && <CopyField value={value} />}
    </li>
  );
}

/** Ohne diesen Schritt bleibt die Kontenliste leer, auch wenn die Anmeldung bei der Bank klappt. */
function LinkBank({ bank }: { bank: string | null }) {
  const { t } = useTranslation("sync");
  const name = bank ?? t("enableBanking.link.yourBank");
  return (
    <ul className="list-disc space-y-1.5 pl-4 text-sm text-subtle marker:text-subtle/60">
      <li>{t("enableBanking.link.open")}</li>
      <li>{t("enableBanking.link.choose", { bank: name })}</li>
      <li>{t("enableBanking.link.login", { bank: name })}</li>
      <li>{t("enableBanking.link.every")}</li>
    </ul>
  );
}

/** Einmalige Einrichtung. Thesarium hat keinen Server, deshalb legt jeder seinen eigenen kostenlosen Zugang an. */
function Setup({ bankName, onReady }: { bankName: string | null; onReady: (redirectUrl: string) => void }) {
  const { t } = useTranslation("sync");
  const [file, setFile] = useState<{ name: string; pem: string } | null>(null);
  const [appId, setAppId] = useState("");
  /** Rücksprungadresse, sobald der Zugang geprüft und gespeichert ist */
  const [saved, setSaved] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);

  async function chooseFile() {
    setError(null);
    try {
      const chosen = await pickKeyFile();
      if (!chosen) return;
      setFile(chosen);
      setAppId(appIdFromFileName(chosen.name) ?? "");
    } catch (e) {
      setError(toSyncError(e));
    }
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
      await saveEnableBanking({ ...candidate, redirectUrl });
      setSaved(redirectUrl);
    } catch (e) {
      setError(toSyncError(e));
    } finally {
      setChecking(false);
    }
  }

  if (file && saved) return <DiscardKeyFile name={file.name} onDone={() => onReady(saved)} />;
  return (
    <div className="space-y-5">
      <p className="text-sm text-subtle">{t("enableBanking.setup.intro")}</p>
      <Steps>
        <Step number={1} title={t("enableBanking.setup.signIn")}>
          <p className="text-sm text-subtle">{t("enableBanking.setup.signInText")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void openUrl(ENABLE_BANKING_SIGNUP_URL)}>
            <ExternalLink />
            {t("enableBanking.setup.open")}
          </Button>
        </Step>
        <Step number={2} title={t("enableBanking.setup.form")}>
          <ul className="rounded-control border border-border p-3">
            <FormField label="1. Choose your application's environment" hint={t("enableBanking.form.environment")} />
            <FormField label="2. Choose how to generate a private RSA key …" hint={t("enableBanking.form.key")} />
            <FormField label="Application name" value="Thesarium" />
            <FormField label="Allowed redirect URLs (one per line)" value={ENABLE_BANKING_REDIRECT_URL} />
            <FormField label="Application description" value={t("enableBanking.form.descriptionValue")} />
            <FormField label="Email for data protection matters" hint={t("enableBanking.form.email")} />
            <FormField label="Privacy URL of the application" value={ENABLE_BANKING_PRIVACY_URL} />
            <FormField label="Terms URL of the application" value={ENABLE_BANKING_TERMS_URL} />
            <FormField label="Register" hint={t("enableBanking.form.register")} />
          </ul>
          <p className="text-xs text-subtle">{t("enableBanking.form.optional")}</p>
        </Step>
        <Step number={3} title={t("enableBanking.link.title", { bank: bankName ?? t("enableBanking.link.yourBank") })}>
          <LinkBank bank={bankName} />
        </Step>
        <Step number={4} title={t("enableBanking.setup.keyFile")}>
          <Button type="button" variant="outline" size="sm" onClick={() => void chooseFile()}>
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
      </Steps>
      <p className="text-xs text-subtle">{t("enableBanking.setup.storage")}</p>
      {error && <ErrorNote error={error} />}
      <Button className="w-full" disabled={!file || !appId.trim() || checking} onClick={() => void check()}>
        {checking && <Loader2 className="animate-spin" />}
        {t("enableBanking.setup.check")}
      </Button>
    </div>
  );
}

/** Nach dem Einrichten liegt der Schlüssel noch lesbar unter „Downloads“. Weggeworfen wird er nur auf Wunsch. */
function DiscardKeyFile({ name, onDone }: { name: string; onDone: () => void }) {
  const { t } = useTranslation("sync");
  const [busy, setBusy] = useState(false);

  async function discard() {
    setBusy(true);
    try {
      await trashKeyFile();
      toast.success(t("enableBanking.keyFile.done"));
    } catch (e) {
      toast.error(t("enableBanking.keyFile.failed", { name }), { description: toSyncError(e).technicalDetail, duration: Infinity, closeButton: true });
    }
    onDone();
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-3" role="status">
        <CircleCheck className="size-5 shrink-0 text-positive" aria-hidden="true" />
        <div className="min-w-0 space-y-1 text-sm">
          <p className="font-medium text-ink">{t("enableBanking.keyFile.title")}</p>
          <p className="break-words text-subtle">{t("enableBanking.keyFile.text", { name })}</p>
        </div>
      </div>
      <Button className="w-full" disabled={busy} onClick={() => void discard()}>
        {t("enableBanking.keyFile.trash")}
      </Button>
      <Button variant="ghost" className="w-full" disabled={busy} onClick={onDone}>
        {t("enableBanking.keyFile.keep")}
      </Button>
    </div>
  );
}

/** So lange dauert eine Freigabe in der App höchstens, wenn alles klappt. */
const SLOW_AFTER_MS = 60_000;

/** Während der Anmeldung: was jetzt zu tun ist und nach einer Weile, woran es liegen kann. */
function WaitingHelp({ inApp }: { inApp: boolean }) {
  const { t } = useTranslation("sync");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!inApp) return slow && <p className="text-sm text-subtle">{t("enableBanking.login.slow")}</p>;
  return (
    <div className="space-y-2 rounded-control bg-fill px-3 py-2 text-sm text-ink" role="status">
      <p>{t("enableBanking.login.confirm")}</p>
      {slow && <p>{t("enableBanking.login.slowInApp")}</p>}
    </div>
  );
}

interface BankLoginProps extends Props {
  redirectUrl: string;
  initiallyUnlocked: string[];
  onResetSetup: () => void;
}

/** Womit sich Kunden bei ihrer Bank anmelden, wenn das nicht auf der Hand liegt. */
const LOGIN_HINTS = { c24: "enableBanking.login.hint.c24" } as const;

function BankLogin({ redirectUrl, bankName, renewing = false, initiallyUnlocked, onConnected, onResetSetup }: BankLoginProps) {
  const { t } = useTranslation("sync");
  const [banks, setBanks] = useState<EnableBankingBank[] | null>(null);
  const [search, setSearch] = useState("");
  const [bank, setBank] = useState<EnableBankingBank | null>(null);
  const [unlocked, setUnlocked] = useState(initiallyUnlocked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SyncError | null>(null);
  /** Die Anmeldung läuft im Browser: Der Nutzer fügt die Adresse ein, auf der er am Ende landet. */
  const [browserLogin, setBrowserLogin] = useState<{ state: string } | null>(null);
  /** Gewünschte Dauer der Freigabe in Tagen, ohne Wahl gilt die längste */
  const [days, setDays] = useState<number | undefined>(undefined);
  const [redirected, setRedirected] = useState("");

  /** Zählt jede Anmeldung und jeden Abbruch. Was zu einer älteren Nummer gehört, darf nichts mehr öffnen oder melden. */
  const current = useRef(0);

  // Ohne den Dialog wartet niemand mehr auf das Ergebnis.
  useEffect(
    () => () => {
      current.current += 1;
      void closeBankLogin().catch(() => undefined);
    },
    [],
  );

  function cancelLogin() {
    current.current += 1;
    setError(new SyncError("login_cancelled"));
    setBusy(false);
    void closeBankLogin().catch(() => undefined);
  }

  useEffect(() => {
    let active = true;
    new EnableBankingClient()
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
  }, [bankName]);

  async function finish(url: string, state: string, selected: EnableBankingBank, isCurrent: () => boolean) {
    const session = await new EnableBankingClient().finishLogin(url, state);
    if (!isCurrent()) return;
    onConnected({
      provider: "enable_banking",
      name: selected.name,
      config: { bank: selected.name, country: selected.country },
      validUntil: session.validUntil,
      accounts: session.accounts,
      sessionId: session.sessionId,
    });
  }

  async function attempt(action: (isCurrent: () => boolean) => Promise<void>) {
    const own = (current.current += 1);
    const isCurrent = () => current.current === own;
    setBusy(true);
    setError(null);
    try {
      await action(isCurrent);
    } catch (e) {
      if (!isCurrent()) return;
      const failure = toSyncError(e);
      setError(failure);
      // Der Code aus der Adresse gilt nur einmal, ein zweiter Versuch braucht eine neue Anmeldung.
      if (failure.code === "accounts_not_linked") {
        setBrowserLogin(null);
        setUnlocked((banks) => banks.filter((name) => name !== bankKey(bank?.name ?? "")));
      }
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }

  const loginInBrowser = (selected: EnableBankingBank) =>
    attempt(async (isCurrent) => {
      setBrowserLogin(null);
      const { url, state } = await new EnableBankingClient().startLogin(selected, redirectUrl, days);
      if (!isCurrent()) return;
      setRedirected("");
      setBrowserLogin({ state });
      await openBankPage(url);
    });

  /** Der eingefügten Adresse fehlt noch etwas, oder sie gehört zu einer anderen Anmeldung? Dann wartet Thesarium auf „Weiter“. */
  function handlePaste(text: string, state: string, selected: EnableBankingBank) {
    setRedirected(text);
    try {
      readLoginCode(text, state);
    } catch {
      return;
    }
    void attempt((isCurrent) => finish(text, state, selected, isCurrent));
  }

  /** Ersatzweg, falls die Anmeldung im Browser nicht klappt */
  const loginInWindow = (selected: EnableBankingBank) =>
    attempt(async (isCurrent) => {
      setBrowserLogin(null);
      const { url, state, authorizationId } = await new EnableBankingClient().startLogin(selected, redirectUrl, days);
      if (!isCurrent()) return;
      const redirect = await openBankLogin(url, redirectUrl, t("enableBanking.login.windowTitle", { bank: selected.name })).catch((e) => {
        const failure = toSyncError(e);
        throw failure.code === "login_timeout" && authorizationId
          ? new SyncError("login_timeout", t("enableBanking.login.reference", { id: authorizationId }))
          : failure;
      });
      if (!isCurrent()) return;
      if (!redirect) throw new SyncError("login_cancelled");
      await finish(redirect, state, selected, isCurrent);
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

  const inApp = confirmsInApp(bank);
  const loginHint = LOGIN_HINTS[bankKey(bank.name) as keyof typeof LOGIN_HINTS];
  const hint = loginHint && <p className="rounded-control bg-fill px-3 py-2 text-sm text-ink">{t(loginHint)}</p>;
  const otherBank = (
    <button
      type="button"
      className="text-subtle underline"
      disabled={busy}
      onClick={() => {
        setBrowserLogin(null);
        setDays(undefined);
        setBank(null);
      }}
    >
      {t("enableBanking.login.otherBank")}
    </button>
  );

  // Erst freischalten, dann anmelden. Andersherum ist die Anmeldung umsonst: Es kommen keine Konten an.
  if (!unlocked.includes(bankKey(bank.name))) {
    return (
      <div className="space-y-4">
        {error && <ErrorNote error={error} />}
        <p className="text-sm text-ink">{t("enableBanking.link.twice", { bank: bank.name })}</p>
        <section className="space-y-2.5 rounded-control border border-border p-3">
          <h3 className="text-sm font-medium text-ink">{t("enableBanking.link.title", { bank: bank.name })}</h3>
          <LinkBank bank={bank.name} />
          {hint}
          <Button type="button" variant="outline" size="sm" onClick={() => void openUrl(ENABLE_BANKING_SIGNUP_URL)}>
            <ExternalLink />
            {t("enableBanking.setup.open")}
          </Button>
        </section>
        <Button
          className="w-full"
          onClick={() => {
            setError(null);
            setUnlocked((banks) => [...banks, bankKey(bank.name)]);
          }}
        >
          {t("enableBanking.link.done", { bank: bank.name })}
        </Button>
        <div className="text-xs">{otherBank}</div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!busy && !browserLogin && (
        <>
          <p className="text-sm text-ink">{t(renewing ? "enableBanking.login.renewText" : "enableBanking.login.why")}</p>
          <p className="text-sm text-subtle">{t(inApp ? "enableBanking.login.descriptionInApp" : "enableBanking.login.description", { bank: bank.name })}</p>
          <p className="text-sm text-subtle">{t("enableBanking.login.address")}</p>
        </>
      )}
      {hint}
      {error && <ErrorNote error={error} />}
      {browserLogin ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt((isCurrent) => finish(redirected, browserLogin.state, bank, isCurrent));
          }}
        >
          <WaitingHelp inApp={inApp} />
          <div className="space-y-1.5">
            <Label htmlFor="eb-redirect">{t("enableBanking.login.pasteLabel")}</Label>
            <Input id="eb-redirect" value={redirected} disabled={busy} onChange={(e) => handlePaste(e.target.value, browserLogin.state, bank)} className="font-mono text-xs" />
            <p className="text-xs text-subtle">{t("enableBanking.login.pasteHint")}</p>
          </div>
          <Button type="submit" className="w-full" disabled={busy || !redirected.trim()}>
            {busy && <Loader2 className="animate-spin" />}
            {t("enableBanking.login.finish")}
          </Button>
        </form>
      ) : busy ? (
        <>
          <WaitingHelp inApp={inApp} />
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm text-subtle">
              <Loader2 className="size-4 animate-spin" />
              {t("enableBanking.login.waiting")}
            </p>
            <Button variant="outline" size="sm" onClick={cancelLogin}>
              {t("enableBanking.login.cancel")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <ConsentLength options={consentDays(bank)} value={days} onChange={setDays} />
          <Button className="w-full" onClick={() => void loginInBrowser(bank)}>
            <ExternalLink />
            {t("enableBanking.login.start", { bank: bank.name })}
          </Button>
        </>
      )}
      {!busy && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {browserLogin && (
            <button type="button" className="text-subtle underline" onClick={() => void loginInBrowser(bank)}>
              {t("enableBanking.login.reopen")}
            </button>
          )}
          {(browserLogin || error) && (
            <button type="button" className="text-subtle underline" onClick={() => void loginInWindow(bank)}>
              {t("enableBanking.login.useWindow")}
            </button>
          )}
          {!renewing && otherBank}
        </div>
      )}
    </div>
  );
}

/** Wer Thesarium nur kurz ausprobiert, gibt den Zugriff auch nur kurz frei. */
function ConsentLength({ options, value, onChange }: { options: number[]; value: number | undefined; onChange: (days: number) => void }) {
  const { t } = useTranslation("sync");
  if (options.length < 2) return null;
  const [longest] = options;
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <Label htmlFor="eb-days">{t("enableBanking.login.validity.label")}</Label>
        <p className="mt-0.5 text-xs text-subtle">{t("enableBanking.login.validity.hint")}</p>
      </div>
      <Select value={String(value ?? longest)} onValueChange={(days) => onChange(Number(days))}>
        <SelectTrigger id="eb-days" className="w-[190px] shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((days) => (
            <SelectItem key={days} value={String(days)}>
              {t(days === longest ? "enableBanking.login.validity.max" : "enableBanking.login.validity.days", { count: days })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
