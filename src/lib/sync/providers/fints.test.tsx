import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { FintsClient, plainChallenge } from "./fints";
import { parseCamt, parseMt535, parseMt940 } from "./fintsFormats";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const invokeMock = vi.mocked(invoke);

const entry = (over: { status?: string; currency?: string; direction?: string; details?: string } = {}) => `
  <Ntry><Amt Ccy="${over.currency ?? "EUR"}">12.34</Amt><CdtDbtInd>${over.direction ?? "DBIT"}</CdtDbtInd>${over.status ?? "<Sts>BOOK</Sts>"}
    <BookgDt><Dt>2026-12-16</Dt></BookgDt><ValDt><Dt>2026-12-17</Dt></ValDt><NtryDtls>${
      over.details ??
      `<TxDtls><RltdPties><Dbtr><Nm>Max Mustermann</Nm></Dbtr><Cdtr><Nm>Stadtwerke</Nm></Cdtr><CdtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></CdtrAcct></RltdPties>
       <RmtInf><Ustrd>Strom</Ustrd><Ustrd>Dezember</Ustrd></RmtInf></TxDtls>`
    }</NtryDtls><AddtlNtryInf>Lastschrift</AddtlNtryInf></Ntry>`;
const camt = (...entries: string[]) => `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02"><BkToCstmrAcctRpt><Rpt>${entries.join("")}</Rpt></BkToCstmrAcctRpt></Document>`;

describe("Antworten der Bank", () => {
  it("liest camt.052, auch die neuere Schreibweise", () => {
    const payer = "<TxDtls><RltdPties><Dbtr><Pty><Nm>Arbeitgeber</Nm></Pty></Dbtr></RltdPties></TxDtls>";
    const rows = parseCamt(
      camt(
        entry(),
        entry({ status: "<Sts><Cd>BOOK</Cd></Sts>", direction: "CRDT", details: payer }),
        entry({ details: "<TxDtls/><TxDtls/>" }),
        entry({ status: "<Sts>PDNG</Sts>" }),
        entry({ currency: "USD" }),
      ),
    );
    expect(rows).toEqual([
      { syncId: null, bookingDate: "2026-12-16", valueDate: "2026-12-17", amountCents: -1234, counterparty: "Stadtwerke", counterpartyIban: "DE89370400440532013000", purpose: "Strom Dezember" },
      expect.objectContaining({ amountCents: 1234, counterparty: "Arbeitgeber" }),
      expect.objectContaining({ amountCents: -1234, counterparty: "Lastschrift", purpose: "Lastschrift" }),
    ]);
    expect(() => parseCamt("<html/>")).toThrow();
  });

  it("liest MT940 mit Umbruch, Storno und Jahreswechsel", () => {
    const text = [
      ":20:STARTUMS", ":25:12030000/111", ":28C:0", ":60F:C261201EUR100,00",
      ":61:2612161216DR12,34N005NONREF", ":86:105?00FOLGELASTSCHRIFT?20EREF+123?21SVWZ+Strom Dezember?22 2026 Kunde 4711ABWA+Haus?30BYLADEM1001?31DE89370400440532013000?32Stadt", "werke Musterstadt",
      ":61:2701021231CR5,N051NONREF", ":86:166?00GUTSCHRIFT?20Danke?32Erika Muster",
      ":61:261220RC7,50N051NONREF", ":86:Rückgabe",
      ":62F:C261220EUR85,16", "-", "",
    ].join("\r\n");
    expect(parseMt940(text)).toEqual([
      { syncId: null, bookingDate: "2026-12-16", valueDate: "2026-12-16", amountCents: -1234, counterparty: "Stadtwerke Musterstadt", counterpartyIban: "DE89370400440532013000", purpose: "Strom Dezember 2026 Kunde 4711" },
      expect.objectContaining({ bookingDate: "2026-12-31", valueDate: "2027-01-02", amountCents: 500, counterparty: "Erika Muster", purpose: "Danke" }),
      expect.objectContaining({ amountCents: -750, counterparty: "Rückgabe", purpose: "Rückgabe" }),
    ]);
  });

  it("liest den Depotbestand aus MT535", () => {
    const text = [
      ":16R:GENL", ":28E:1/ONLY", ":16S:GENL",
      ":16R:FIN", ":35B:ISIN IE00B4L5Y983", "/DE/A0RPWH", "iShares Core", "MSCI World", ":90B::MRKT//ACTU/EUR101,5", ":98A::PRIC//20261223", ":93B::AGGR//UNIT/2,5", ":19A::HOLD//EUR253,75", ":70E::HOLD//1STK", "290,12+EUR", ":16S:FIN",
      ":16R:FIN", ":35B:ISIN DE0001102580", "Bund", ":90A::MRKT//PRCT/98,", ":93B::AGGR//UNIT/10,", ":19A::HOLD//EUR9,8", ":16S:FIN",
      ":16R:ADDINFO", ":16S:ADDINFO", "-",
    ].join("\r\n");
    expect(parseMt535(text)).toEqual([
      { isin: "IE00B4L5Y983", name: "iShares Core MSCI World", shares: 2.5, purchasePriceCents: 9012, priceCents: 10_150, priceDate: "2026-12-23", currency: "EUR" },
      { isin: "DE0001102580", name: "Bund", shares: 10, purchasePriceCents: null, priceCents: 98, priceDate: null, currency: "EUR" },
    ]);
  });
});

describe("Gespräch", () => {
  const done = (data: unknown = { type: "nothing" }) => ({ kind: "done", data });
  const tan = (inApp: boolean) => ({ kind: "tan", inApp, text: "Bitte<br>freigeben", image: null, wait: 2 });
  const accounts = done({ type: "accounts", historyDays: 90, accounts: [{ id: "A", iban: "DE1", name: "Giro", currency: "EUR", depot: false }] });
  const calls = () => invokeMock.mock.calls.map(([command, args]) => [command, (args as { action?: { kind: string } }).action?.kind].filter(Boolean).join(":"));

  const reset = () => invokeMock.mockReset().mockResolvedValue(undefined);
  beforeEach(() => void reset());

  it("wählt das Verfahren, wartet auf die Freigabe und nennt die Konten", async () => {
    vi.useFakeTimers();
    try {
      for (const step of [{ kind: "method", choices: [{ id: "940", name: "App" }] }, tan(true), tan(true), done(), accounts]) invokeMock.mockResolvedValueOnce(step);
      const onTan = vi.fn(() => new Promise<string | null>(() => undefined));
      const login = FintsClient.login({ bankCode: "12030000", user: "max" }, "pin", onTan, () => Promise.resolve("940"));
      await vi.advanceTimersByTimeAsync(10_000);
      const client = await login;
      expect(calls()).toEqual(["fints_open", "fints_continue:method", "fints_continue:tan", "fints_continue:tan", "fints_continue:read"]);
      expect(onTan).toHaveBeenCalledTimes(1);
      expect(client.listAccounts()).toEqual([{ externalId: "A", name: "Giro", iban: "DE1", kind: "cash", currency: "EUR" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("beendet das Gespräch bei Abbruch und wiederholt eine falsche PIN nicht", async () => {
    invokeMock.mockResolvedValueOnce(tan(false));
    await expect(FintsClient.login({ connectionId: 1 }, "pin", () => Promise.resolve(null), () => Promise.resolve(null))).rejects.toMatchObject({ code: "login_cancelled" });
    expect(calls()).toEqual(["fints_open", "fints_close"]);

    reset();
    invokeMock.mockRejectedValueOnce("invalid_credentials: 9942 PIN falsch");
    await expect(FintsClient.login({ connectionId: 1 }, "pin", () => Promise.resolve(null), () => Promise.resolve(null))).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(calls()).toEqual(["fints_open", "fints_close"]);
  });

  it("fragt nur den Zeitraum an, den die Bank aufbewahrt", async () => {
    for (const step of [done(), accounts, done({ type: "documents", format: "camt", documents: [camt(entry())] }), done({ type: "balance", amount: "-5.5", currency: "EUR", date: "20261224" })]) invokeMock.mockResolvedValueOnce(step);
    const client = await FintsClient.login({ connectionId: 1 }, "pin", () => Promise.resolve(null), () => Promise.resolve(null));
    const [data] = await client.fetchAccounts([{ externalId: "A", kind: "cash", since: null }]);
    expect(data.balance).toEqual({ cents: -550, date: "2026-12-24" });
    expect(data.transactions).toHaveLength(1);
    const { action } = invokeMock.mock.calls[2][1] as { action: { task: { from: string } } };
    const days = (Date.now() - Date.parse(action.task.from)) / 86_400_000;
    expect(days).toBeGreaterThan(88);
    expect(days).toBeLessThan(92);
  });

  it("zeigt Aufforderungen ohne HTML", () => {
    expect(plainChallenge("Bitte<br/><b>freigeben</b>")).toBe("Bitte\nfreigeben");
  });
});
