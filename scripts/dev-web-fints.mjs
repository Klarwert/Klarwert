/**
 * Spielt für `npm run dev:web` eine Bank mit FinTS, damit sich Anmeldung, Freigabe und Abruf ohne Konto, ohne PIN und ohne
 * Registriernummer ansehen lassen. Nichts davon geht ins Netz, und nichts davon landet im fertigen Programm.
 *
 * Der Anmeldename steuert, was passiert:
 *
 * | Anmeldename | Verhalten |
 * |---|---|
 * | `tan` | fragt nach dem TAN-Verfahren und dann nach einer TAN |
 * | `gesperrt` | der Zugang ist gesperrt |
 * | `neu` | die Bank kennt Thesarium noch nicht |
 * | alles andere | Freigabe in der App, nach zwei Nachfragen erteilt |
 *
 * Die PIN `falsch` lehnt sie ab.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const banks = JSON.parse(readFileSync(resolve(import.meta.dirname, "../src-tauri/src/fints/banks.json"), "utf8"));

/** Offene Gespräche und gespeicherte Zugänge. Übersteht einen Neustart von Vite im selben Prozess. */
const state = (globalThis.__thesariumDevFints ??= { calls: new Map(), saved: new Map(), rejected: 0 });

const DAY_MS = 86_400_000;
const day = (daysAgo) => new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10).replaceAll("-", "");

const ACCOUNTS = [
  { id: "1234567890/00", iban: "DE02120300000000202051", name: "Girokonto", currency: "EUR", depot: false, card: false, historyDays: 450 },
  { id: "4000000000000001/00", iban: "", name: "Visa-Karte", currency: "EUR", depot: false, card: true, historyDays: 450 },
  { id: "1234567890/10", iban: "", name: "Depot", currency: "EUR", depot: true, card: false, historyDays: null },
];

const booking = (daysAgo, amount, name, purpose) =>
  `:61:${day(daysAgo).slice(2)}${day(daysAgo).slice(4)}${amount < 0 ? "D" : "C"}${Math.abs(amount).toFixed(2).replace(".", ",")}N005NONREF\r\n:86:105?00BUCHUNG?20SVWZ+${purpose}?32${name}`;

const DOCUMENTS = {
  "1234567890/00": () => [
    [`:20:DEMO`, `:25:12030000/1234567890`, `:28C:0`, `:60F:C${day(60).slice(2)}EUR1000,00`, booking(35, 3120.5, "Muster GmbH", "Gehalt"), booking(30, -890, "Hausverwaltung Beispiel", "Miete"), booking(12, -64.23, "REWE SAGT DANKE", "Einkauf"), booking(3, -12.99, "Netflix International", "Abo"), "-"].join("\r\n"),
  ],
  "4000000000000001/00": () => [[`:20:DEMO`, `:25:12030000/4000`, `:28C:0`, `:60F:C${day(60).slice(2)}EUR0,00`, booking(9, -23.4, "Deutsche Bahn", "Fahrkarte"), "-"].join("\r\n")],
  "1234567890/10": () => [
    [":16R:GENL", ":28E:1/ONLY", ":16S:GENL", ":16R:FIN", ":35B:ISIN IE00B3RBWM25", "/DE/A1JX52", "VANGUARD FTSE ALL-WORLD U.ETF", ":90B::MRKT//ACTU/EUR141,2", `:98A::PRIC//${day(1)}`, ":93B::AGGR//UNIT/42,5", ":19A::HOLD//EUR6001,", ":70E::HOLD//1STK", "2118,75+EUR", ":16S:FIN", "-"].join("\r\n"),
  ],
};

const done = (data = { type: "nothing" }) => ({ kind: "done", data });
const inApp = (wait) => ({ kind: "tan", inApp: true, text: "Bitte bestätige die Anmeldung in der App deiner Bank.", image: null, wait, automatic: true });
const METHODS = [
  { id: "940", name: "Freigabe in der App" },
  { id: "910", name: "chipTAN manuell" },
];

function read({ kind, account }) {
  if (kind === "accounts") return done({ type: "accounts", accounts: ACCOUNTS });
  if (kind === "balance") return done({ type: "balance", amount: account.startsWith("4") ? "-23.4" : "2153.28", currency: "EUR", date: day(0) });
  return done({ type: "documents", format: kind === "holdings" ? "mt535" : "mt940", documents: DOCUMENTS[account]() });
}

function open({ session, pin, access, connection }) {
  if (state.rejected >= 2) throw "pin_stopped";
  const own = access ?? state.saved.get(connection);
  if (!own) throw "missing_credentials";
  if (pin === "falsch") {
    state.rejected += 1;
    throw "invalid_credentials: FinTS 9942";
  }
  if (own.user === "gesperrt") throw "access_locked: FinTS 3938";
  if (own.user === "neu") throw "not_registered: FinTS 9110";
  state.rejected = 0;
  state.calls.set(session, { access: own, polls: 0 });
  return own.user === "tan" ? { kind: "method", choices: METHODS } : inApp(2);
}

function proceed({ session, action }) {
  const call = state.calls.get(session);
  if (!call) throw "session_expired";
  if (action.kind === "read") return read(action.task);
  if (action.kind === "method" && action.id === "910") return { kind: "tan", inApp: false, text: "Startcode 12345678<br>Gib die TAN ein.", image: null, wait: 2, automatic: true };
  if (action.kind === "method" || (action.tan === null && (call.polls += 1) < 2)) return inApp(2);
  return done();
}

export const fintsCommands = {
  fints_banks: () => banks.map(({ group, code, name, url }) => ({ group, code, name, server: new URL(url).hostname })),
  fints_allow_login: () => void (state.rejected = 0),
  fints_open: open,
  fints_continue: proceed,
  fints_save: ({ session, connection }) => void state.saved.set(connection, state.calls.get(session)?.access),
  fints_forget: ({ connection }) => void state.saved.delete(connection),
  fints_close: ({ session }) => void state.calls.delete(session),
};
