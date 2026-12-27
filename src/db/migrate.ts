import { getDb, runInTransaction } from "@/db/client";
import { MIGRATIONS } from "@/db/migrations";
import { seedTemplateCategories } from "@/db/repositories/categories";
import { MigrationError, NewerDatabaseError } from "@/lib/errors";

/**
 * Teilt ein SQL-Skript an Top-Level-Semikola in Einzelstatements auf.
 * Berücksichtigt Semikola innerhalb von '...'-String-Literalen (inkl. '' als
 * escapetes Anführungszeichen) sowie innerhalb von `--`-Zeilenkommentaren,
 * damit z. B. `check (x in (';'))` oder `-- hex; ...` nicht fälschlich brechen.
 */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inString = false;
  let inLineComment = false;

  for (let idx = 0; idx < sql.length; idx += 1) {
    const char = sql[idx];
    current += char;

    if (inLineComment) {
      if (char === "\n") inLineComment = false;
      continue;
    }

    if (char === "'") {
      if (inString && sql[idx + 1] === "'") {
        current += sql[idx + 1];
        idx += 1;
      } else {
        inString = !inString;
      }
    } else if (!inString && char === "-" && sql[idx + 1] === "-") {
      inLineComment = true;
      current += sql[idx + 1];
      idx += 1;
    } else if (char === ";" && !inString) {
      const trimmed = current.slice(0, -1).trim();
      if (trimmed.length > 0) statements.push(trimmed);
      current = "";
    }
  }

  const rest = current.trim();
  if (rest.length > 0) statements.push(rest);

  return statements;
}

/**
 * Stellt sicher, dass nach einem abgebrochenen oder fehlgeschlagenen Migrationsversuch
 * (z. B. wenn _fix_temp oder _clean_temp-Tabellen existieren) die Datenbank vor dem
 * Ausführen ausstehender Migrationen in einen sauberen Zustand zurückversetzt wird.
 */
async function sanitizeDatabaseState(): Promise<void> {
  const db = await getDb();
  await db.execute("PRAGMA foreign_keys = OFF;");
  try {
    // "_rebuild_old" deckt Leichen aus Table-Rebuild-Migrationen ab (z. B. rules_rebuild_old aus
    // Migration 016), die vor dem Transaktions-Fix in migrate.ts (siehe applyMigrations) bei einem
    // mittendrin fehlschlagenden Rebuild dauerhaft liegen bleiben konnten. Bereits betroffene
    // Installationen heilen sich damit beim nächsten Start selbst, ohne die Migration erneut
    // ausführen zu müssen (die ohnehin idempotent wäre, aber so schneller wieder lauffähig ist).
    const tempTables = await db.select<{ name: string }[]>(
      "select name from sqlite_master where type = 'table' and (name like '%_fix_temp%' or name like '%_clean_temp%' or name like '%_temp' or name like '%_rebuild_old')",
    );

    for (const tempTable of tempTables) {
      const tempName = tempTable.name;
      const baseName = tempName
        .replace("_fix_temp", "")
        .replace("_clean_temp", "")
        .replace("_rebuild_old", "")
        .replace("_temp", "");

      if (!baseName) continue;

      const mainTableCheck = await db.select<{ count: number }[]>(
        `select count(*) as count from sqlite_master where type = 'table' and name = '${baseName}'`,
      );

      const mainExists = mainTableCheck.length > 0 && mainTableCheck[0].count > 0;

      if (mainExists) {
        let mainCount = 0;
        let tempCount = 0;
        try {
          const resM = await db.select<{ count: number }[]>(`select count(*) as count from ${baseName}`);
          mainCount = resM[0]?.count ?? 0;
        } catch {
          // Tabelle existiert nicht (mehr) oder ist nicht lesbar, mainCount bleibt 0
        }
        try {
          const resT = await db.select<{ count: number }[]>(`select count(*) as count from ${tempName}`);
          tempCount = resT[0]?.count ?? 0;
        } catch {
          // Temp-Tabelle existiert nicht (mehr) oder ist nicht lesbar, tempCount bleibt 0
        }

        if (mainCount === 0 && tempCount > 0) {
          await db.execute(`drop table if exists ${baseName}`);
          await db.execute(`alter table ${tempName} rename to ${baseName}`);
        } else {
          await db.execute(`drop table if exists ${tempName}`);
        }
      } else {
        await db.execute(`alter table ${tempName} rename to ${baseName}`);
      }
    }
  } catch (e) {
    console.warn("Sanitize database state notice:", e);
  } finally {
    await db.execute("PRAGMA foreign_keys = ON;");
  }
}

let migrationsRun: Promise<void> | null = null;

/** Führt alle noch nicht angewendeten, nummerierten Migrationen beim App-Start aus. */
export async function runMigrations(): Promise<void> {
  if (!migrationsRun) {
    migrationsRun = applyMigrations();
  }
  return migrationsRun;
}

/** Spalten, die ältere oder unvollständige Datenbanken nicht haben, auf die spätere Migrationen aber bauen. */
const ESSENTIAL_COLUMNS: Record<string, Record<string, string>> = {
  categories: {
    is_hidden: "integer not null default 0",
    is_template: "integer not null default 0",
    is_system: "integer not null default 0",
    sort_order: "integer not null default 0",
    is_deleted: "integer not null default 0",
    template_key: "text",
  },
  transactions: {
    value_date: "text",
    extra_fields_json: "text",
    fingerprint: "text",
    import_id: "integer",
    category_id: "integer",
    categorization_source: "text default 'none'",
    applied_rule_id: "integer",
    merchant_id: "integer",
    categorization_confidence: "real",
    is_reviewed: "integer default 1",
    is_transfer: "integer default 0",
    transfer_pair_id: "integer",
    transfer_status: "text",
    is_saving: "integer default 0",
    sparzweck_id: "integer",
    exclude_from_stats: "integer default 0",
    contract_id: "integer",
    recurring_payment_id: "integer",
    depot_kind: "text",
    real_payee: "text",
    is_deleted: "integer default 0",
  },
  import_profiles: {
    source_version: "text",
    import_all_columns: "integer not null default 0",
    account_column_index: "integer",
    locally_modified: "integer not null default 0",
  },
  assets: {
    iban: "text",
    is_settlement: "integer not null default 0",
  },
  rules: {
    created_from: "text not null default 'manual'",
    source_contract_id: "integer",
  },
  categorization_log: {
    alternatives_json: "text",
  },
  contracts: {
    is_manual: "integer not null default 0",
    amount_tolerance_percent: "real not null default 5",
    merchant_id: "integer",
    confidence: "real",
  },
  recurring_payments: {
    category_id: "integer",
  },
  persons: {
    birth_year: "integer",
    kirchensteuer_aktiv: "integer not null default 0",
    bundesland: "text",
  },
};

async function ensureEssentialColumnsExist(): Promise<void> {
  const db = await getDb();
  const rows = await db.select<{ table_name: string; column_name: string }[]>(
    `select m.name as table_name
          , c.name as column_name
     from sqlite_master m
     join pragma_table_info(m.name) c
     where m.type = 'table'`,
  );
  const existing = new Map<string, Set<string>>();
  for (const row of rows) {
    const columns = existing.get(row.table_name) ?? new Set<string>();
    existing.set(row.table_name, columns.add(row.column_name));
  }
  for (const [table, columns] of Object.entries(ESSENTIAL_COLUMNS)) {
    const present = existing.get(table);
    if (!present) continue;
    for (const [column, definition] of Object.entries(columns)) {
      if (!present.has(column)) await db.execute(`alter table ${table} add column ${column} ${definition}`);
    }
  }
}

async function verifySchemaIntegrity(): Promise<void> {
  const db = await getDb();
  const tables = await db.select<{ name: string; sql: string }[]>(
    "select name, sql from sqlite_master where type='table'",
  );

  const expectedChecks: Record<string, string[]> = {
    transactions: ["'merchant'", "'similarity'", "'rule'", "'contract'", "'manual'"],
    contracts: ["'suggested_ended'", "'detected'", "'confirmed'", "'price_changed'", "'paused'", "'ended'"],
    assets: ["'account'", "'valuable'", "'giro'", "'tagesgeld'", "'kreditkarte'", "'depot'", "'darlehen'"],
    persons: ["'adult'", "'child'"],
  };

  for (const [tableName, checks] of Object.entries(expectedChecks)) {
    const tableDef = tables.find((t) => t.name === tableName);
    if (!tableDef) continue;
    for (const check of checks) {
      if (!tableDef.sql.includes(check)) {
        throw new Error(
          `Schema-Integritätsprüfung fehlgeschlagen: Tabelle '${tableName}' Check-Constraint fehlt '${check}' (Veraltetes Schema).`,
        );
      }
    }
  }
}

async function tableExists(name: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.select<{ n: number }[]>("select count(*) as n from sqlite_master where type = 'table' and name = $1", [name]);
  return rows[0].n > 0;
}

async function applyMigrations(): Promise<void> {
  const db = await getDb();

  // Erst nur lesen: Eine Datenbank aus einer neueren App bleibt unberührt.
  const applied = (await tableExists("_migrations"))
    ? await db.select<{ version: number }[]>("select version from _migrations")
    : [];
  const appliedVersions = new Set(applied.map((row) => row.version));
  const newestKnown = Math.max(...MIGRATIONS.map((m) => m.version));
  const databaseVersion = Math.max(0, ...appliedVersions);
  if (databaseVersion > newestKnown) {
    throw new NewerDatabaseError(
      "Deine Daten wurden mit einer neueren Version von Thesarium gespeichert. Bitte installiere die aktuelle Version.",
      `Datenbank: Version ${databaseVersion}, diese App: bis ${newestKnown}`,
    );
  }

  // Vor jeder Änderung am Aufbau eine Kopie. Ohne Kopie wird nichts geändert.
  if (applied.length > 0 && MIGRATIONS.some((m) => !appliedVersions.has(m.version))) {
    const { createAutoBackup } = await import("@/lib/backups");
    try {
      await createAutoBackup();
    } catch (e) {
      throw new MigrationError(
        "Vor dem Aktualisieren der Datenbank konnte keine Sicherungskopie angelegt werden. Bitte prüfe, ob genug Speicherplatz frei ist.",
        String(e),
      );
    }
  }

  // Bereinige evtl. vorhandene temporäre Tabellen aus vorherigen abgebrochenen Durchläufen
  await sanitizeDatabaseState();

  // Stellt sicher, dass neuere Spalten existieren, selbst bei unvollständigen/älteren DB-Ständen
  await ensureEssentialColumnsExist();

  await db.execute(
    `create table if not exists _migrations (
      version integer primary key
    , name text not null
    , applied_at text not null default (datetime('now'))
    )`,
  );

  try {
    // Führe die einmalige TS-Migration aus, BEVOR neue SQL-Migrationen laufen.
    // So kann sie auf Tabellen (wie rule_templates) zugreifen, bevor diese ggf. in neuen Migrationen gedroppt werden.
    const { migrateRuleTemplatesToMerchants } = await import("@/db/repositories/migrateRuleTemplates");
    await migrateRuleTemplatesToMerchants();
  } catch (e) {
    // Wenn die Tabelle z.B. schon gedroppt wurde oder ein anderer Fehler auftritt.
    console.warn("Rule-template -> merchant migration notice:", e);
  }

  const pending = MIGRATIONS.filter((m) => !appliedVersions.has(m.version));

  if (pending.length > 0) {
    await db.execute("PRAGMA foreign_keys = OFF;");
    try {
      for (const migration of pending) {
        const sql = await migration.load();
        // CLAUDE.md "Daten-Robustheit": jede Migration läuft in EINER Transaktion, Rollback bei
        // Fehler, kein Teilzustand. Vorher fehlte das hier komplett – ein mitten in einem
        // Table-Rebuild (z. B. Migration 016, rules -> rules_rebuild_old -> rules) fehlschlagender
        // Schritt hinterließ die Zwischentabelle dauerhaft, weil nichts zurückgerollt wurde
        // ("no such table: main.rules_rebuild_old" bei jedem folgenden Start). Mit echtem
        // BEGIN/COMMIT/ROLLBACK pro Migration bleibt bei einem Fehler der Vorzustand vollständig
        // erhalten und dieselbe, korrekte Migration wird beim nächsten Start einfach erneut versucht.
        await runInTransaction(async (txDb) => {
          // Erneut aufrufen (nicht nur einmal vor der Schleife): bei einer wirklich frischen
          // Installation existiert z. B. `transactions` beim ersten Aufruf ganz oben noch nicht
          // (Migration 1 legt die Tabelle erst an) – die dortigen ALTER TABLE-Versuche schlagen
          // dann mit "no such table" fehl (stillschweigend ignoriert) und Spalten wie `value_date`
          // fehlen dadurch tatsächlich, wenn ein späteres Rebuild (z. B. Migration 008/009) sie schon
          // beim Kopieren aus der alten Tabelle braucht ("no such column: value_date"). Idempotent
          // und billig genug, um vor jeder Migration erneut zu laufen.
          await ensureEssentialColumnsExist();
          for (const statement of splitStatements(sql)) {
            try {
              await txDb.execute(statement);
            } catch (e) {
              const errStr = String(e).toLowerCase();
              // Ignoriere unschädliche Fehler, wenn Spalten/Tabellen/Indizes bereits existieren
              if (
                errStr.includes("duplicate column name") ||
                errStr.includes("already exists")
              ) {
                console.warn(
                  `[Migration v${migration.version} '${migration.name}'] Ignoriere redundantes DDL:`,
                  statement,
                );
              } else {
                throw e;
              }
            }
          }
          await txDb.execute(
            "insert into _migrations (version, name) values ($1, $2)",
            [migration.version, migration.name],
          );
        });
      }
    } finally {
      await db.execute("PRAGMA foreign_keys = ON;");
    }
  }

  // HINWEIS: Der frühere "Self-healing check" hier wurde entfernt (verursachte selbst einen Bug).
  // Er suchte per `sql like '%_old%'` nach vermeintlich verwaisten Tabellen und spielte bei jedem
  // App-Start pauschal fixAllForeignKeys009 erneut ein. Problem: `rules.source_contract_id` enthielt
  // dauerhaft die Textreferenz "contracts_old" (Altlast einer früheren Rename-Migration) – das ließ
  // die Prüfung auf JEDEM Start anschlagen und den alten (Vor-012-)contracts-Rebuild erneut laufen,
  // wodurch migrate.ts Migration 012 (merchant_id/confidence/amount_tolerance_percent) bei jedem
  // Neustart wieder rückgängig gemacht wurde ("no such column: merchant_id" beim Import). Migration
  // 016 behebt den Ist-Zustand einmalig und endgültig; ein pauschaler Text-Scan über alle Tabellen
  // ist zu fehleranfällig, um ihn als wiederkehrenden Automatismus zu behalten.

  // Stellt sicher, dass Standard-Kategorien und Händler immer existieren (idempotent, siehe CLAUDE.md "Daten-Robustheit")
  await seedTemplateCategories();
  try {
    const { seedDefaultMerchants } = await import("@/db/seedMerchants");
    await seedDefaultMerchants();
  } catch (e) {
    console.warn("Merchant seed notice:", e);
  }

  // B3: Migrations-Integritätsprüfung beim Start
  await verifySchemaIntegrity();
}

/**
 * Repariert die Datenbank: Führt Bereinigung verwaister Temp-Tabellen aus,
 * wendet ausstehende Migrationen an und führt ein PRAGMA quick_check aus.
 */
export async function repairDatabase(): Promise<void> {
  migrationsRun = null;
  const db = await getDb();
  await sanitizeDatabaseState();
  await applyMigrations();
  const checkResult = await db.select<{ quick_check: string }[]>("PRAGMA quick_check;");
  if (checkResult.length > 0 && checkResult[0].quick_check !== "ok") {
    throw new Error(`Integritätsprüfung fehlgeschlagen: ${checkResult[0].quick_check}`);
  }
}

/**
 * Setzt die komplette Datenbank auf Werkszustand zurück.
 * Löscht alle Benutzertabellen, führt Migrationen neu aus und setzt Onboarding zurück.
 */
export async function resetDatabase(): Promise<void> {
  migrationsRun = null;
  const db = await getDb();

  await db.execute("PRAGMA foreign_keys = OFF;");
  try {
    const tables = await db.select<{ name: string }[]>(
      "select name from sqlite_master where type = 'table' and name not like 'sqlite_%'",
    );
    for (const { name } of tables) {
      await db.execute(`drop table if exists ${name}`);
    }
  } finally {
    await db.execute("PRAGMA foreign_keys = ON;");
  }

  await applyMigrations();

  await db.execute(
    "insert or replace into settings (key, value) values ('onboarding_done', '0')",
  );
}

