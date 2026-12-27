import { beforeEach, describe, expect, it } from "vitest";
import { __setTestDatabase, getDb, runInTransaction, withoutWrites } from "@/db/client";
import { createSqliteTestDatabase } from "@/test/sqliteTestDb";

const pause = () => new Promise((resolve) => setTimeout(resolve, 2));

async function values(): Promise<string[]> {
  const rows = await (await getDb()).select<{ v: string }[]>("select v from t order by id");
  return rows.map((r) => r.v);
}

describe("runInTransaction", () => {
  beforeEach(async () => {
    __setTestDatabase(createSqliteTestDatabase());
    await (await getDb()).execute("create table t (id integer primary key, v text)");
  });

  it("trennt gleichzeitig gestartete Transaktionen: ein Fehler rollt nur die eigene zurück", async () => {
    const good = runInTransaction(async (db) => {
      await db.execute("insert into t (v) values ('a1')");
      await pause();
      await db.execute("insert into t (v) values ('a2')");
    });
    const bad = runInTransaction(async (db) => {
      await db.execute("insert into t (v) values ('b')");
      await pause();
      throw new Error("Abbruch");
    });
    const later = runInTransaction((db) => db.execute("insert into t (v) values ('c')"));
    const results = await Promise.allSettled([good, bad, later]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect(await values()).toEqual(["a1", "a2", "c"]);
  });

  it("rollt eine innere Transaktion zurück, ohne die äußere zu verlieren", async () => {
    await runInTransaction(async (db) => {
      await db.execute("insert into t (v) values ('außen')");
      await runInTransaction(async (inner) => {
        await inner.execute("insert into t (v) values ('innen')");
        throw new Error("nur innen");
      }, db).catch(() => undefined);
    });
    expect(await values()).toEqual(["außen"]);
  });

  it("schreibt nichts, solange eine Sicherung läuft, und danach weiter", async () => {
    const seen: string[][] = [];
    const before = runInTransaction(async (db) => {
      await pause();
      await db.execute("insert into t (v) values ('vorher')");
    });
    const backup = withoutWrites(async () => {
      seen.push(await values());
      await pause();
      seen.push(await values());
      throw new Error("Platte voll");
    });
    const after = runInTransaction((db) => db.execute("insert into t (v) values ('nachher')"));
    const results = await Promise.allSettled([before, backup, after]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect(seen).toEqual([["vorher"], ["vorher"]]);
    expect(await values()).toEqual(["vorher", "nachher"]);
  });
});
