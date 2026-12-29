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

  it("liest eine Kartenzahlung ohne Namen, wie die DKB sie in camt.052.001.08 schickt", () => {
    const xml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.08"><BkToCstmrAcctRpt><GrpHdr><MsgId>1</MsgId></GrpHdr><Rpt><Acct><Id><Othr><Id>4000</Id></Othr></Id><Ccy>EUR</Ccy></Acct>
      <Bal><Amt Ccy="EUR">5.00</Amt></Bal><Ntry><Amt Ccy="EUR">23.40</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-10-09</Dt></BookgDt><ValDt><Dt>2026-10-09</Dt></ValDt>
      <BkTxCd><Prtry><Cd>NMSC</Cd></Prtry></BkTxCd><NtryDtls><TxDtls><Amt Ccy="EUR">23.40</Amt><RmtInf><Ustrd>Deutsche Bahn Berlin</Ustrd></RmtInf></TxDtls></NtryDtls><AddtlNtryInf>Kartenumsatz</AddtlNtryInf></Ntry></Rpt></BkToCstmrAcctRpt></Document>`;
    expect(parseCamt(xml)).toEqual([expect.objectContaining({ amountCents: -2340, counterparty: "Deutsche Bahn Berlin", purpose: "Deutsche Bahn Berlin", counterpartyIban: null })]);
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
      // So schickt es die DKB: Uhrzeit am Kurs, Name nach 35 Zeichen mitten im Wort umgebrochen
      ":16R:FIN", ":35B:ISIN LU0000000002", "/DE/A1W3CQ", "MUSTER WORLD SOC.RESPONS. NAMENS-ANT", "EILE ACC. O.N.", ":90B::MRKT//ACTU/EUR33,22", ":98C::PRIC//20260109210244", ":93B::AGGR//UNIT/652,", ":16R:SUBBAL", ":93C::TAVI//UNIT/AVAI/652,", ":16S:SUBBAL", ":19A::HOLD//EUR21659,44", ":70E::HOLD//1STK++++20220902", "221,2012438+EUR", ":16S:FIN",
      ":16R:ADDINFO", ":16S:ADDINFO", "-",
    ].join("\r\n");
    expect(parseMt535(text)).toEqual([
      { isin: "IE00B4L5Y983", name: "iShares Core MSCI World", shares: 2.5, purchasePriceCents: 9012, priceCents: 10_150, priceDate: "2026-12-23", currency: "EUR" },
      { isin: "DE0001102580", name: "Bund", shares: 10, purchasePriceCents: null, priceCents: 98, priceDate: null, currency: "EUR" },
      { isin: "LU0000000002", name: "MUSTER WORLD SOC.RESPONS. NAMENS-ANTEILE ACC. O.N.", shares: 652, purchasePriceCents: 2120.1244, priceCents: 3322, priceDate: "2026-01-09", currency: "EUR" },
    ]);
  });
});

describe("Gespräch", () => {
  const done = (data: unknown = { type: "nothing" }) => ({ kind: "done", data });
  const tan = (inApp: boolean) => ({ kind: "tan", inApp, text: "Bitte<br>freigeben", image: null, wait: 2, automatic: true });
  const giro = { id: "1/00", iban: "DE1", name: "Giro", currency: "EUR", depot: false, card: false, historyDays: 90 };
  const accounts = done({ type: "accounts", accounts: [giro] });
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
      expect(client.listAccounts()).toEqual([{ externalId: "1/00", name: "Giro", iban: "DE1", kind: "cash", currency: "EUR", card: false }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("beendet das Gespräch bei Abbruch und wiederholt eine falsche PIN nicht", async () => {
    invokeMock.mockResolvedValueOnce(tan(false));
    await expect(FintsClient.login({ connectionId: 1 }, "pin", () => Promise.resolve(null), () => Promise.resolve(null))).rejects.toMatchObject({ code: "login_cancelled" });
    expect(calls()).toEqual(["fints_open", "fints_close"]);

    reset();
    invokeMock.mockRejectedValueOnce("invalid_credentials: FinTS 9942");
    await expect(FintsClient.login({ connectionId: 1 }, "pin", () => Promise.resolve(null), () => Promise.resolve(null))).rejects.toMatchObject({ code: "invalid_credentials", technicalDetail: "FinTS 9942" });
    expect(calls()).toEqual(["fints_open", "fints_close"]);
  });

  it("fragt erst nach der Bestätigung des Nutzers, wenn die Bank kein Nachfragen von selbst erlaubt", async () => {
    for (const step of [{ ...tan(true), automatic: false }, { ...tan(true), automatic: false }, done(), accounts]) invokeMock.mockResolvedValueOnce(step);
    const onTan = vi.fn(() => Promise.resolve(""));
    await FintsClient.login({ connectionId: 1 }, "pin", onTan, () => Promise.resolve(null));
    expect(onTan).toHaveBeenCalledTimes(2);
    expect(onTan).toHaveBeenCalledWith(expect.objectContaining({ type: "bankApp", confirm: true }), expect.anything());
  });

  it("sagt, wenn die Bank keine Konten nennt", async () => {
    for (const step of [done(), done({ type: "accounts", accounts: [] })]) invokeMock.mockResolvedValueOnce(step);
    await expect(FintsClient.login({ connectionId: 1 }, "pin", () => Promise.resolve(null), () => Promise.resolve(null))).rejects.toMatchObject({ code: "no_fints_accounts" });
    expect(calls().slice(-1)).toEqual(["fints_close"]);
  });

  it("fragt nur den Zeitraum an, den die Bank aufbewahrt", async () => {
    for (const step of [done(), accounts, done({ type: "documents", format: "camt", documents: [camt(entry())] }), done({ type: "balance", amount: "-5.5", currency: "EUR", date: "20261224" })]) invokeMock.mockResolvedValueOnce(step);
    const client = await FintsClient.login({ connectionId: 1 }, "pin", () => Promise.resolve(null), () => Promise.resolve(null));
    const [data] = await client.fetchAccounts([{ externalId: "9/00", kind: "cash", since: null }, { externalId: "1/ALT", kind: "cash", since: null }]);
    // Das aufgelöste Konto fehlt, das mit umbenanntem Unterkonto bleibt.
    expect(data.externalId).toBe("1/ALT");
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
