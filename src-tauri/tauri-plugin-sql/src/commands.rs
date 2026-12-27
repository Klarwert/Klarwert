// Copyright 2019-2023 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

use indexmap::IndexMap;
use serde_json::Value as JsonValue;
use sqlx::migrate::Migrator;
use tauri::{command, AppHandle, Runtime, State};

use crate::{DbInstances, DbPool, Error, LastInsertId, Migrations};

/// Thesarium (angepasst): Es gibt genau eine Datenbank. Andere Dateien lassen sich nicht öffnen.
const THESARIUM_DB: &str = "sqlite:thesarium.db";

/// Thesarium (angepasst): Diese Befehle könnten Dateien an beliebigen Orten anlegen oder die
/// Verschlüsselung ändern. Die Oberfläche braucht keinen davon.
const BLOCKED: [&str; 5] = ["attach", "vacuum", "rekey", "sqlcipher_export", "load_extension"];

fn check_query(query: &str) -> Result<(), Error> {
    let blocked = query
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .any(|word| BLOCKED.iter().any(|b| word.eq_ignore_ascii_case(b)));
    if blocked {
        return Err(Error::InvalidDbUrl("Diese Abfrage ist nicht erlaubt".to_string()));
    }
    Ok(())
}

#[command]
pub(crate) async fn load<R: Runtime>(
    app: AppHandle<R>,
    db_instances: State<'_, DbInstances>,
    migrations: State<'_, Migrations>,
    db: String,
) -> Result<String, crate::Error> {
    if db != THESARIUM_DB {
        return Err(Error::InvalidDbUrl(db));
    }
    // Thesarium (angepasst): Nach einem Neuladen der Oberfläche ist die alte Verbindung noch offen,
    // womöglich mitten in einer Transaktion.
    crate::close_all(&app).await;
    let pool = DbPool::connect(&db, &app).await?;

    if let Some(migrations) = migrations.0.lock().await.remove(&db) {
        let migrator = Migrator::new(migrations).await?;
        pool.migrate(&migrator).await?;
    }

    db_instances.0.write().await.insert(db.clone(), pool);

    Ok(db)
}

/// Allows the database connection(s) to be closed; if no database
/// name is passed in then _all_ database connection pools will be
/// shut down.
#[command]
pub(crate) async fn close(
    db_instances: State<'_, DbInstances>,
    db: Option<String>,
) -> Result<bool, crate::Error> {
    let instances = db_instances.0.read().await;

    let pools = if let Some(db) = db {
        vec![db]
    } else {
        instances.keys().cloned().collect()
    };

    for pool in pools {
        let db = instances.get(&pool).ok_or(Error::DatabaseNotLoaded(pool))?;
        db.close().await;
    }

    Ok(true)
}

/// Execute a command against the database
#[command]
pub(crate) async fn execute(
    db_instances: State<'_, DbInstances>,
    db: String,
    query: String,
    values: Vec<JsonValue>,
) -> Result<(u64, LastInsertId), crate::Error> {
    check_query(&query)?;
    let instances = db_instances.0.read().await;

    let db = instances.get(&db).ok_or(Error::DatabaseNotLoaded(db))?;
    db.execute(query, values).await
}

#[command]
pub(crate) async fn select(
    db_instances: State<'_, DbInstances>,
    db: String,
    query: String,
    values: Vec<JsonValue>,
) -> Result<Vec<IndexMap<String, JsonValue>>, crate::Error> {
    check_query(&query)?;
    let instances = db_instances.0.read().await;

    let db = instances.get(&db).ok_or(Error::DatabaseNotLoaded(db))?;
    db.select(query, values).await
}

#[cfg(test)]
mod tests {
    use super::check_query;

    #[test]
    fn blocks_other_database_files() {
        assert!(check_query("select * from transactions where note = 'attached'").is_ok());
        assert!(check_query("ATTACH DATABASE '/tmp/x.db' AS x").is_err());
        assert!(check_query("/* */ vacuum\n into '/tmp/x.db'").is_err());
        assert!(check_query("pragma rekey = 'x'").is_err());
        assert!(check_query("select sqlcipher_export('x')").is_err());
    }
}
