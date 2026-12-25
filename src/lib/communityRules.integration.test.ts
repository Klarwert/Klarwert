import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __setTestDatabase } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { listMerchants } from "@/db/repositories/merchants";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { updateCommunityDataIfDue } from "@/lib/communityRules";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

const merchants = (version: string, name: string) => ({
  schema_version: 1,
  source_version: version,
  merchants: [{ canonical_name: name, display_name: name, default_category_template_key: "lebenshaltung.lebensmittel_getraenke", status: "active", aliases: [{ type: "name_exact", field: "counterparty", value: name }] }],
});
const banks = { schema_version: 1, source_version: "1", profiles: [] };
const respond = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const names = async () => (await listMerchants()).map((m) => m.display_name);

beforeEach(async () => {
  __setTestDatabase(createSqliteTestDatabase());
  await resetDatabase();
});
afterEach(() => vi.unstubAllGlobals());

describe("Community-Daten", () => {
  it("fragt nichts ab, solange die Suche nach Updates aus ist", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await updateCommunityDataIfDue()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("bleibt bei den mitgelieferten Listen, solange nichts freigegeben ist", async () => {
    await setSetting("check_updates_on_startup", "1");
    const before = await names();
    vi.stubGlobal("fetch", () => respond({}, 404));
    expect(await updateCommunityDataIfDue()).toBe(false);
    expect(await names()).toEqual(before);
  });

  it("holt höchstens wöchentlich und nur einen neuen Stand", async () => {
    await setSetting("check_updates_on_startup", "1");
    const fetchMock = vi.fn((url: string) => respond(url.endsWith("haendler.json") ? merchants("1", "Testmarkt Süd") : banks));
    vi.stubGlobal("fetch", fetchMock);
    expect(await updateCommunityDataIfDue()).toBe(true);
    expect(await names()).toContain("Testmarkt Süd");
    const calls = fetchMock.mock.calls.length;
    expect(await updateCommunityDataIfDue()).toBe(false);
    expect(fetchMock.mock.calls.length).toBe(calls);

    await setSetting("community_last_check", "2020-01-01");
    expect(await updateCommunityDataIfDue()).toBe(false); // derselbe Stand
    await setSetting("community_last_check", "2020-01-01");
    fetchMock.mockImplementation((url: string) => respond(url.endsWith("haendler.json") ? merchants("2", "Testmarkt Nord") : banks));
    expect(await updateCommunityDataIfDue()).toBe(true);
    expect(await names()).toContain("Testmarkt Nord");
  });

  it("übernimmt nichts aus einer kaputten Datei", async () => {
    await setSetting("check_updates_on_startup", "1");
    const before = await names();
    vi.stubGlobal("fetch", (url: string) => respond(url.endsWith("haendler.json") ? { schema_version: 1, source_version: "9", merchants: [{ boese: true }] } : banks));
    await expect(updateCommunityDataIfDue()).rejects.toThrow();
    expect(await names()).toEqual(before);
    expect(await getSetting("community_version")).toBe("");
  });
});
