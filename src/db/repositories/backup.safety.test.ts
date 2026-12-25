import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb } from "@/db/client";
import { resetDatabase } from "@/db/migrate";
import { exportBackupJson, importBackupJson } from "@/db/repositories/backup";
import { createPerson, listPersons } from "@/db/repositories/persons";
import { isRegexPatternSafe } from "@/db/repositories/merchants";
import { bulkUpdate } from "@/db/repositories/transactions";
import { undoBulkJoinAdd } from "@/lib/transactionBulkActions";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

describe("Schutz vor fehlerhaften und manipulierten Dateien", () => {
  beforeEach(async () => {
    __setTestDatabase(createSqliteTestDatabase());
    await resetDatabase();
    await createPerson({ name: "Alex" });
  });

  const names = async () => (await listPersons()).map((p) => p.name);

  it.each(['{"tables":{}}', '{"version":2,"exported_at":"2026-01-01","tables":{"settings":[]}}', "kein JSON", "[]"])(
    "lehnt %s ab und lässt die Daten stehen",
    async (content) => {
      await expect(importBackupJson(content)).rejects.toThrow();
      expect(await names()).toEqual(["Alex"]);
    },
  );

  it("lehnt ein Backup aus einer neueren App ab", async () => {
    const backup = JSON.parse(await exportBackupJson());
    backup.schema_version += 1;
    await expect(importBackupJson(JSON.stringify(backup))).rejects.toThrow(/neueren Version/);
    expect(await names()).toEqual(["Alex"]);
  });

  it("führt keine Befehle aus, die in Spaltennamen versteckt sind", async () => {
    const backup = JSON.parse(await exportBackupJson());
    backup.tables.persons = backup.tables.persons.map((p: Record<string, unknown>) => ({
      ...p,
      "name) values ('x'); drop table transactions; --": "x",
    }));
    await importBackupJson(JSON.stringify(backup));
    expect(await names()).toEqual(["Alex"]);
    expect(await (await getDb()).select("select count(*) as n from transactions")).toEqual([{ n: 0 }]);
  });

  it("übernimmt aus dem Verlauf nur bekannte Tabellen und Spalten", async () => {
    await expect(
      undoBulkJoinAdd({ table: "persons" as never, parentColumn: "1=1 or id", childColumn: "id", rows: [{ parentId: 1, childId: 1 }] }),
    ).rejects.toThrow();
    await bulkUpdate([1], { "is_deleted = 1, purpose": "x" } as never);
    expect(await names()).toEqual(["Alex"]);
  });

  it("lässt nur Suchmuster zu, die sicher schnell sind", () => {
    for (const evil of ["(a|a)*b", "((a)+)+b", "(a|aa)+$", "(a+){2,40}b", "a*a*a*b", "(a)\\1", "(?:x+x+)+y"]) {
      expect(isRegexPatternSafe(evil), evil).toBe(false);
    }
    for (const good of ["(einkauf bei|shop)[a-zäöü: ]{0,20}netflix", "^rewe\\b", "amazon.*prime"]) {
      expect(isRegexPatternSafe(good), good).toBe(true);
    }
  });
});
