import { beforeEach, describe, expect, it, vi } from "vitest";
import { __setTestDatabase } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { createBankConnection, listBankConnections } from "@/db/repositories/bankConnections";
import { getSetting } from "@/db/repositories/settings";
import { getQuoteSettings, saveQuoteSettings } from "@/lib/quotes";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";
import { disconnectEverything, getServices, readReport, type SecurityReport } from "./security";
import { forgetCredentials } from "./sync/connect";
import { setUpdateSearch } from "./updater";

interface NativeState {
  sessions: Record<string, string>;
  hasKey: boolean;
  alpaca: boolean;
  ended: string[];
  status: number;
  error: string;
}
/** Nativer Teil im Speicher: Schlüsselbund und die Anfragen an Enable Banking. */
const native = vi.hoisted((): NativeState => ({ sessions: {}, hasKey: true, alpaca: true, ended: [], status: 200, error: "ASPSP_ERROR" }));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: (command: string, args: Record<string, unknown>) => {
    switch (command) {
      case "vault_overview":
        return Promise.resolve({ enableBanking: native.hasKey ? { appId: "app", redirectUrl: "https://localhost" } : null, comdirect: null, sessions: { ...native.sessions }, alpaca: native.alpaca });
      case "vault_set_session":
        delete native.sessions[args.connection as string];
        return Promise.resolve(null);
      case "vault_delete":
        native.sessions = {};
        native.hasKey = false;
        return Promise.resolve(null);
      case "set_api_credential":
        native.alpaca = false;
        return Promise.resolve(null);
      case "http_request": {
        const { method, url } = (args as { request: { method: string; url: string } }).request;
        if (native.status === 200) native.ended.push(`${method} ${new URL(url).pathname}`);
        return Promise.resolve({ status: native.status, headers: {}, body: native.status === 200 ? "{}" : JSON.stringify({ error: native.error }) });
      }
      default:
        return Promise.reject(new Error(`Unerwarteter Aufruf: ${command}`));
    }
  },
}));

async function connect(name: string, provider: "enable_banking" | "scalable" = "enable_banking"): Promise<number> {
  const id = await createBankConnection({ provider, name, config: {}, validUntil: null });
  if (provider === "enable_banking") native.sessions[String(id)] = `freigabe-${name}`;
  return id;
}

beforeEach(async () => {
  Object.assign(native, { sessions: {}, hasKey: true, alpaca: true, ended: [], status: 200, error: "ASPSP_ERROR" });
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
});

describe("Alle Verbindungen trennen", () => {
  it("beendet die Freigaben, löscht jeden Zugang und schaltet ab, was von selbst läuft", async () => {
    await connect("DKB");
    await connect("Scalable", "scalable");
    await saveQuoteSettings({ ...(await getQuoteSettings()), enabled: true, privacyAccepted: true });
    await setUpdateSearch(true);
    expect(await getServices()).toEqual({ quotes: "yahoo", updates: true });

    expect(await disconnectEverything()).toEqual([]);
    expect(native).toMatchObject({ sessions: {}, hasKey: false, alpaca: false, ended: ["DELETE /sessions/freigabe-DKB"] });
    expect(await listBankConnections()).toEqual([]);
    expect(await getServices()).toEqual({ quotes: null, updates: false });
    expect(await getSetting("update_question_done")).toBe("1");
  });

  it("trennt auch ohne Internet, nennt aber die Banken, deren Freigabe weitergilt", async () => {
    await connect("DKB");
    await connect("C24");
    native.status = 503;
    expect(await disconnectEverything()).toEqual(["C24", "DKB"]);
    expect(await listBankConnections()).toEqual([]);
    expect(native.sessions).toEqual({});
  });
});

describe("Zugangsdaten entfernen", () => {
  it("beendet vorher die Freigaben und lässt die Verbindungen zum Neuanmelden stehen", async () => {
    await connect("DKB");
    expect(await forgetCredentials()).toEqual([]);
    expect(native.ended).toEqual(["DELETE /sessions/freigabe-DKB"]);
    expect((await listBankConnections()).map((c) => c.status)).toEqual(["expired"]);
  });

  it("beendet auch Freigaben, deren Verbindung es nicht mehr gibt", async () => {
    // So steht es nach dem Zurücksetzen einer Datenbank, die sich nicht öffnen ließ.
    native.sessions["7"] = "freigabe-alt";
    expect(await forgetCredentials()).toEqual([]);
    expect(native.ended).toEqual(["DELETE /sessions/freigabe-alt"]);
    Object.assign(native, { sessions: { "7": "freigabe-alt" }, hasKey: false });
    expect(await forgetCredentials()).toEqual(["Enable Banking"]);
  });

  it("hält eine schon abgelaufene Freigabe nicht für einen Fehler", async () => {
    await connect("DKB");
    Object.assign(native, { status: 401, error: "EXPIRED_SESSION" });
    expect(await forgetCredentials()).toEqual([]);
  });
});

describe("Ergebnis der Sicherheitsprüfung", () => {
  const fine: SecurityReport = { encrypted: true, intact: true, backup: { name: "a.db", readable: true }, copy: null, scalable: null };
  const read = (change: Partial<SecurityReport>, place: "keychain" | "file" | "password" = "keychain") => readReport({ ...fine, ...change }, place);

  it("ist nur gut, wenn alles geprüft und in Ordnung ist", () => {
    expect(read({})).toEqual({ findings: ["encrypted", "backupGood"], good: true });
    expect(read({ copy: { name: "a.db", readable: true } }).good).toBe(true);
  });

  it.each([
    [{ encrypted: false }, "notEncrypted"],
    [{ intact: false }, "damaged"],
    [{ backup: null }, "backupMissing"],
    [{ backup: { name: "a.db", readable: false } }, "backupBad"],
    [{ backup: { name: "a.db", readable: null } }, "backupUnknown"],
    [{ copy: { name: "a.db", readable: false } }, "copyBad"],
    [{ copy: { name: "a.db", readable: null } }, "copyUnknown"],
  ] as const)("%o meldet %s und ist nicht gut", (change, finding) => {
    const { findings, good } = read(change);
    expect(findings).toContain(finding);
    expect(good).toBe(false);
  });

  it("warnt, wenn der Schlüssel offen neben der Datenbank liegt", () => {
    expect(read({}, "file")).toMatchObject({ good: false, findings: ["encrypted", "keyInFile", "backupGood"] });
  });
});
