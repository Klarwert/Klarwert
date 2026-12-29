import { invoke } from "@tauri-apps/api/core";
import { todayIso } from "@/lib/dates";
import { addDays } from "@/lib/portfolio/performance";
import { nativeError } from "../native";
import { SyncError, type BankClient, type SyncAccount, type SyncAccountData, type TanHandler, type WantedAccount } from "../types";
import { parseCamt, parseMt535, parseMt940 } from "./fintsFormats";
import { dropClearingIbans, firstValidDate, toCents } from "./shared";

/**
 * FinTS: direkt zur Bank, ohne Dienst dazwischen. Das Gespräch führt der native Teil (src-tauri/src/fints),
 * hier stehen nur die Fragen an den Nutzer und die Übersetzung der Antworten.
 *
 * Ohne Registriernummer im Bau liefert `listFintsBanks` eine leere Liste, dann erscheint dieser Weg nirgends.
 */

const OVERLAP_DAYS = 30;
const FIRST_SYNC_DAYS = 730;
const APPROVAL_TIMEOUT_MS = 180_000;

export interface FintsBank {
  /** Kürzel wie in `lib/providers/guides.ts` */
  group: string;
  /** Bankleitzahl */
  code: string;
  name: string;
  /** Server, an den PIN und Anmeldename gehen */
  server: string;
}

export interface FintsChoice {
  id: string;
  name: string;
}

/** Fragt nach TAN-Verfahren oder Gerät, null bei Abbruch. */
export type ChoiceHandler = (kind: "method" | "medium", choices: FintsChoice[]) => Promise<string | null>;

interface NativeAccount {
  id: string;
  iban: string;
  name: string;
  currency: string;
  depot: boolean;
  card: boolean;
  /** So viele Tage bewahrt die Bank Umsätze auf */
  historyDays: number | null;
}

type Data =
  | { type: "nothing" }
  | { type: "accounts"; accounts: NativeAccount[] }
  | { type: "balance"; amount: string; currency: string; date: string }
  | { type: "documents"; format: "camt" | "mt940" | "mt535"; documents: string[] };

type Step =
  | { kind: "method" | "medium"; choices: FintsChoice[] }
  | { kind: "tan"; inApp: boolean; text: string; image: string | null; wait: number; automatic: boolean }
  | { kind: "done"; data: Data };

type Task = { kind: "accounts" } | { kind: "balance" | "holdings"; account: string } | { kind: "transactions"; account: string; from: string };

const call = <T>(command: string, args: Record<string, unknown>): Promise<T> =>
  invoke<T>(command, args).catch((e: unknown) => {
    throw nativeError(e);
  });

export const listFintsBanks = (): Promise<FintsBank[]> => invoke<FintsBank[]>("fints_banks").catch(() => []);

/** Nach zwei abgelehnten Anmeldungen hält Thesarium an. Hat sich der Nutzer bei der Bank selbst angemeldet, geht es weiter. */
export const allowFintsLogin = (): Promise<void> => call("fints_allow_login", {});

/** Banken schicken Aufforderungen teils mit HTML-Umbrüchen. */
export const plainChallenge = (text: string) =>
  text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .trim();

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class FintsClient implements BankClient {
  private readonly session = crypto.randomUUID();
  private accounts: NativeAccount[] = [];

  private constructor(
    private readonly onTan: TanHandler,
    private readonly onChoice: ChoiceHandler,
  ) {}

  /** `source`: neue Angaben bei der Einrichtung, sonst die Nummer der gespeicherten Verbindung */
  static async login(source: { bankCode: string; user: string } | { connectionId: number }, pin: string, onTan: TanHandler, onChoice: ChoiceHandler): Promise<FintsClient> {
    const client = new FintsClient(onTan, onChoice);
    const [access, connection] = "connectionId" in source ? [null, String(source.connectionId)] : [source, null];
    try {
      await client.settle(await call<Step>("fints_open", { session: client.session, pin, access, connection }));
      const data = await client.read({ kind: "accounts" });
      if (data.type !== "accounts") throw new SyncError("unexpected", "Die Bank nennt keine Konten");
      if (data.accounts.length === 0) throw new SyncError("no_fints_accounts");
      client.accounts = data.accounts;
      return client;
    } catch (e) {
      await client.logout();
      throw e;
    }
  }

  private next(action: Record<string, unknown>): Promise<Step> {
    return call<Step>("fints_continue", { session: this.session, action });
  }

  private async read(task: Task): Promise<Data> {
    return this.settle(await this.next({ kind: "read", task }));
  }

  /** Beantwortet Rückfragen der Bank, bis das Ergebnis da ist. */
  private async settle(first: Step): Promise<Data> {
    let step = first;
    while (step.kind !== "done") {
      if (step.kind === "tan") {
        step = step.inApp ? await this.waitForApproval(step) : await this.askForTan(step);
      } else {
        const id = await this.onChoice(step.kind, step.choices);
        if (!id) throw new SyncError("login_cancelled");
        step = await this.next({ kind: step.kind, id });
      }
    }
    return step.data;
  }

  private async askForTan(step: Step & { kind: "tan" }): Promise<Step> {
    const tan = await this.onTan({ type: "bankTan", challenge: step.image, text: plainChallenge(step.text) }, new AbortController().signal);
    if (!tan) throw new SyncError("login_cancelled");
    return this.next({ kind: "tan", tan: tan.trim() });
  }

  /** Fragt im Abstand nach, den die Bank vorgibt, oder erst, wenn der Nutzer freigegeben hat. */
  private async waitForApproval(first: Step & { kind: "tan" }): Promise<Step> {
    if (!first.automatic) {
      const answer = await this.onTan({ type: "bankApp", challenge: null, text: plainChallenge(first.text), confirm: true }, new AbortController().signal);
      if (answer === null) throw new SyncError("login_cancelled");
      return this.next({ kind: "tan", tan: null });
    }
    const dialog = new AbortController();
    let cancelled = false;
    void this.onTan({ type: "bankApp", challenge: null, text: plainChallenge(first.text) }, dialog.signal).then((answer) => {
      if (answer === null && !dialog.signal.aborted) cancelled = true;
    });
    const deadline = Date.now() + APPROVAL_TIMEOUT_MS;
    try {
      let step: Step = first;
      while (step.kind === "tan" && step.inApp) {
        await wait(step.wait * 1000);
        if (cancelled) throw new SyncError("login_cancelled");
        if (Date.now() > deadline) throw new SyncError("tan_timeout");
        step = await this.next({ kind: "tan", tan: null });
      }
      return step;
    } finally {
      dialog.abort();
    }
  }

  listAccounts(): SyncAccount[] {
    return this.accounts.map((a) => ({ externalId: a.id, name: a.name, iban: a.iban || null, kind: a.depot ? "depot" : "cash", currency: a.currency, card: a.card }));
  }

  /** Merkt sich den Zugang ohne PIN für spätere Abrufe. */
  async remember(connectionId: number): Promise<void> {
    await call("fints_save", { session: this.session, connection: String(connectionId) });
  }

  async fetchAccounts(wanted: WantedAccount[]): Promise<SyncAccountData[]> {
    const result: SyncAccountData[] = [];
    for (const { externalId, kind, since } of wanted) {
      const account = this.find(externalId);
      // Ein aufgelöstes Konto soll die übrigen nicht aufhalten.
      if (!account) continue;
      if (kind === "depot") {
        const data = await this.read({ kind: "holdings", account: externalId });
        const positions = data.type === "documents" ? data.documents.flatMap(parseMt535) : [];
        result.push({ externalId, balance: null, transactions: [], positions, depotTransactions: [] });
        continue;
      }
      // Banken lehnen einen Zeitraum ab, der länger ist als das, was sie aufbewahren.
      const days = Math.min(FIRST_SYNC_DAYS, account.historyDays ?? FIRST_SYNC_DAYS);
      const earliest = addDays(todayIso(), -days);
      const from = since && addDays(since, -OVERLAP_DAYS) > earliest ? addDays(since, -OVERLAP_DAYS) : earliest;
      const data = await this.read({ kind: "transactions", account: externalId, from });
      const balance = await this.read({ kind: "balance", account: externalId });
      result.push({
        externalId,
        balance: balance.type === "balance" ? readBalance(balance) : null,
        transactions: data.type === "documents" ? dropClearingIbans(data.documents.flatMap(data.format === "camt" ? parseCamt : parseMt940)) : [],
        positions: null,
        depotTransactions: [],
      });
    }
    if (result.length === 0) throw new SyncError("no_fints_accounts");
    return result;
  }

  /** Wie im nativen Teil: Ändert sich nur das Unterkonto, bleibt es dasselbe Konto, solange die Nummer eindeutig ist. */
  private find(id: string): NativeAccount | undefined {
    const number = (text: string) => text.slice(0, text.lastIndexOf("/"));
    const same = this.accounts.filter((a) => number(a.id) === number(id));
    return this.accounts.find((a) => a.id === id) ?? (same.length === 1 ? same[0] : undefined);
  }

  async logout(): Promise<void> {
    await invoke("fints_close", { session: this.session }).catch(() => undefined);
  }
}

function readBalance({ amount, currency, date }: { amount: string; currency: string; date: string }) {
  const day = firstValidDate(date.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"));
  const cents = toCents(Number(amount));
  return currency === "EUR" && day && amount && Number.isFinite(cents) ? { cents, date: day } : null;
}

export const forgetFints = (connectionId: number): Promise<void> => call("fints_forget", { connection: String(connectionId) });
