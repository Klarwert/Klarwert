import Database from "@tauri-apps/plugin-sql";

// Single-connection guarantee: dbInstance ist ein Singleton – BEGIN und ROLLBACK
// landen immer auf derselben Connection. Das verhindert die bekannten Bugs
// "cannot rollback - no transaction is active" und "database is locked".
// Niemals einen zweiten Database.load()-Aufruf hinzufügen.
let dbInstance: Database | null = null;
let loading: Promise<Database> | null = null;
let currentBatchId: string | null = null;

/**
 * Gibt die aktuelle batch_id für Operations-Logging zurück.
 * Ist keine Transaktion aktiv, wird eine neue generiert (Single-Operation).
 */
export function getCurrentBatchId(): string {
  if (currentBatchId) return currentBatchId;
  return crypto.randomUUID();
}

/** Öffnet (einmalig) die lokale SQLite-Datenbank. */
export async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;
  if (!loading) {
    loading = Database.load("sqlite:thesarium.db")
      .then(async (db) => {
        await db.execute("PRAGMA journal_mode = WAL;");
        await db.execute("PRAGMA busy_timeout = 5000;");
        await db.execute("PRAGMA foreign_keys = ON;");
        dbInstance = db;
        return db;
      })
      .catch((e) => {
        // Beim nächsten Aufruf neu versuchen, statt den Fehler für immer zu behalten.
        loading = null;
        throw e;
      });
  }
  return loading;
}

/**
 * Test-Seam: injiziert eine Fake-`Database`-Instanz (z. B. ein `node:sqlite`-Adapter, siehe
 * `src/test/sqliteTestDb.ts`), damit Repositories/Pipeline in Vitest-Integrationstests gegen eine
 * echte SQLite-Engine statt gegen den (im Node-Testkontext nicht verfügbaren) Tauri-SQL-Plugin
 * laufen können. Nur für Tests – nie in produktivem App-Code aufrufen.
 */
export function __setTestDatabase(db: Database | null): void {
  dbInstance = db;
  loading = db ? Promise.resolve(db) : null;
  queue = Promise.resolve();
}

let queue: Promise<unknown> = Promise.resolve();
let savepointCounter = 0;

/** Wartet, bis alle laufenden und wartenden Transaktionen fertig sind. */
export async function writesDone(): Promise<void> {
  await queue;
}

/**
 * Führt `fn` aus, während keine Transaktion läuft. Neue warten, bis es fertig ist.
 *
 * Für Sicherungen: Der native Teil öffnet dafür eine zweite Verbindung. Schreibt die App gleichzeitig, konnte
 * SQLite bis 3.51.2 die Datenbank in seltenen Fällen beschädigen (https://sqlite.org/wal.html, „WAL-reset bug“).
 * Nie innerhalb von `runInTransaction` aufrufen, das würde auf sich selbst warten.
 */
export function withoutWrites<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Führt `fn` in einer Transaktion aus. Schlägt etwas fehl, wird alles zurückgerollt.
 *
 * - Jeder mehrschrittige Schreibvorgang läuft hierüber, nirgendwo sonst stehen BEGIN oder COMMIT.
 * - Alle Transaktionen laufen nacheinander, weil es nur eine Verbindung zur Datenbank gibt.
 * - Wer innerhalb einer Transaktion eine Funktion aufruft, die selbst eine startet, reicht sein `db`
 *   als `outer` weiter. Dann wird die innere zum Teil der äußeren (Savepoint). Ohne `outer` würde sie
 *   auf das Ende der äußeren warten, also ewig.
 */
export async function runInTransaction<T>(fn: (db: Database) => Promise<T>, outer?: Database): Promise<T> {
  if (outer) return runInSavepoint(fn, outer);

  const run = queue.then(async () => {
    const db = await getDb();
    await db.execute("begin");
    currentBatchId = crypto.randomUUID();
    try {
      const result = await fn(db);
      await db.execute("commit");
      return result;
    } catch (e) {
      // SQLite rollt bei manchen Fehlern schon selbst zurück, dann gibt es hier nichts mehr zu tun.
      await db.execute("rollback").catch(() => undefined);
      throw e;
    } finally {
      currentBatchId = null;
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

async function runInSavepoint<T>(fn: (db: Database) => Promise<T>, db: Database): Promise<T> {
  savepointCounter += 1;
  const name = `sp_${savepointCounter}`;
  await db.execute(`savepoint ${name}`);
  try {
    const result = await fn(db);
    await db.execute(`release savepoint ${name}`);
    return result;
  } catch (e) {
    await db.execute(`rollback to savepoint ${name}`).catch(() => undefined);
    await db.execute(`release savepoint ${name}`).catch(() => undefined);
    throw e;
  }
}
