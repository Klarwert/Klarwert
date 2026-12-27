//! Arbeiten an der Datenbankdatei selbst: verschlüsseln, prüfen, Sicherungen zurückholen.
//!
//! Regel für alles hier: Erst entsteht eine neue Datei daneben, dann wird sie geprüft, dann ersetzt
//! sie in einem Schritt die alte. Bricht etwas ab, ist die alte Datei unverändert da.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::{AssertSqlSafe, Connection, Executor};

use crate::secret::Secret;

pub const DATABASE: &str = "thesarium.db";
/// So beginnt jede unverschlüsselte SQLite-Datei. Bei SQLCipher sieht der Anfang zufällig aus.
const PLAIN_HEADER: &[u8] = b"SQLite format 3\0";

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Kind {
    Missing,
    Plain,
    Encrypted,
}

pub fn kind(path: &Path) -> Result<Kind, String> {
    let mut start = Vec::new();
    match fs::File::open(path) {
        Ok(file) => file.take(PLAIN_HEADER.len() as u64).read_to_end(&mut start).map_err(|e| e.to_string())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Kind::Missing),
        Err(e) => return Err(e.to_string()),
    };
    // Eine leere Datei ist eine neue Datenbank, in die noch nichts geschrieben wurde.
    Ok(match start.as_slice() {
        [] => Kind::Missing,
        PLAIN_HEADER => Kind::Plain,
        _ => Kind::Encrypted,
    })
}

async fn connect(path: &Path, secret: Option<&Secret>) -> Result<SqliteConnection, sqlx::Error> {
    let mut options = SqliteConnectOptions::new().filename(path);
    if let Some(secret) = secret {
        options = options.pragma("key", format!("\"{}\"", secret.database_key()));
    }
    SqliteConnection::connect_with(&options).await
}

/// Passt der Schlüssel zu dieser Datei?
pub async fn opens(path: &Path, secret: &Secret) -> bool {
    let Ok(mut db) = connect(path, Some(secret)).await else {
        return false;
    };
    let readable = db.execute("select count(*) from sqlite_master").await.is_ok();
    let _ = db.close().await;
    readable
}

/// Lässt sich diese Datei wirklich zurückholen? Liest sie mit dem Schlüssel von vorn bis hinten. SQLCipher prüft
/// dabei die Prüfsumme jeder Seite. Die Datei bleibt unverändert, auch Hilfsdateien entstehen keine.
pub async fn is_readable(path: &Path, secret: &Secret) -> bool {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .immutable(true)
        .pragma("key", format!("\"{}\"", secret.database_key()));
    let Ok(mut db) = SqliteConnection::connect_with(&options).await else {
        return false;
    };
    let healthy = is_healthy(&mut db).await.unwrap_or(false);
    let _ = db.close().await;
    healthy
}

/// Wie `is_readable`, aber für die Datenbank, mit der Thesarium gerade arbeitet.
pub async fn is_intact(database: &Path, secret: &Secret) -> bool {
    let Ok(mut db) = connect(database, Some(secret)).await else {
        return false;
    };
    let healthy = is_healthy(&mut db).await.unwrap_or(false);
    let _ = db.close().await;
    healthy
}

/// Ersetzt eine Einstellung, wenn dort genau der alte Wert steht.
pub async fn replace_setting(path: &Path, secret: &Secret, key: &str, (old, new): (&str, &str)) -> Result<(), sqlx::Error> {
    let mut db = connect(path, Some(secret)).await?;
    let done = sqlx::query("update settings set value = ?1 where key = ?2 and value = ?3").bind(new).bind(key).bind(old).execute(&mut db).await;
    db.close().await?;
    done.map(|_| ())
}

/// Alle Tabellen mit ihrer Zeilenzahl. So fällt auf, wenn beim Kopieren etwas verloren geht. Tabellen, die
/// SQLite für sich selbst anlegt (`sqlite_…`), zählen nicht: Eine frische Kopie braucht sie oft nicht mehr.
async fn row_counts(db: &mut SqliteConnection) -> Result<Vec<(String, i64)>, sqlx::Error> {
    let tables: Vec<(String,)> =
        sqlx::query_as("select name from sqlite_master where type = 'table' and name not like 'sqlite!_%' escape '!' order by name").fetch_all(&mut *db).await?;
    let mut counts = Vec::new();
    for (table,) in tables {
        let quoted = table.replace('"', "\"\"");
        let (rows,): (i64,) = sqlx::query_as(AssertSqlSafe(format!("select count(*) from \"{quoted}\""))).fetch_one(&mut *db).await?;
        counts.push((table, rows));
    }
    Ok(counts)
}

async fn is_healthy(db: &mut SqliteConnection) -> Result<bool, sqlx::Error> {
    let (result,): (String,) = sqlx::query_as("pragma quick_check(1)").fetch_one(&mut *db).await?;
    // Für eine beschädigte Seite liefert SQLCipher seit 4.20 Nullen und meldet den Fehler erst beim nächsten Lesen von
    // der Platte. War es die letzte Seite, stünde oben „ok“. Deshalb Zwischenspeicher leeren und noch einmal lesen.
    db.execute("pragma shrink_memory").await?;
    db.fetch_one("select count(*) from sqlite_master").await?;
    Ok(result == "ok")
}

/// Schreibt eine mit `new` verschlüsselte Kopie und prüft sie gegen das Original.
async fn copy_encrypted(source: &Path, old: Option<&Secret>, target: &Path, new: &Secret) -> Result<(), sqlx::Error> {
    let mut db = connect(source, old).await?;
    // Von einer beschädigten Seite kämen Nullen in die Kopie, und dort fiele es niemandem mehr auf.
    if old.is_some() && !is_healthy(&mut db).await? {
        return Err(sqlx::Error::Protocol("Die Datei ist beschädigt".to_string()));
    }
    // Im WAL-Modus stehen die letzten Änderungen in einer eigenen Datei. Danach steht alles in einer.
    db.execute("pragma wal_checkpoint(truncate)").await?;
    db.execute("pragma journal_mode = delete").await?;
    let expected = row_counts(&mut db).await?;

    // SQLite legt beim Anhängen keine Datei an, wenn die Hauptdatenbank schon da sein musste.
    fs::write(target, "")?;
    sqlx::query("attach database ?1 as ziel key ?2")
        .bind(target.to_string_lossy().into_owned())
        .bind(new.database_key())
        .execute(&mut db)
        .await?;
    db.execute("select sqlcipher_export('ziel')").await?;
    let (version,): (i64,) = sqlx::query_as("pragma main.user_version").fetch_one(&mut db).await?;
    db.execute(AssertSqlSafe(format!("pragma ziel.user_version = {version}"))).await?;
    db.execute("detach database ziel").await?;
    db.close().await?;

    let mut copy = connect(target, Some(new)).await?;
    let complete = is_healthy(&mut copy).await? && row_counts(&mut copy).await? == expected;
    copy.close().await?;
    if complete {
        Ok(())
    } else {
        Err(sqlx::Error::Protocol("Die verschlüsselte Kopie ist nicht vollständig".to_string()))
    }
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

pub fn remove_if_present(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Hilfsdateien einer Datenbank, die es so nicht mehr gibt, würden die neue beschädigen.
pub fn remove_side_files(path: &Path) -> Result<(), String> {
    ["-wal", "-shm", "-journal"].iter().try_for_each(|suffix| remove_if_present(&with_suffix(path, suffix)))
}

/// Nur der eigene Benutzer darf die Datei lesen. Unter Windows gilt das im Benutzerordner ohnehin.
pub fn restrict_access(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if path.is_dir() { 0o700 } else { 0o600 };
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(mode));
    }
    #[cfg(not(unix))]
    let _ = path;
}

/// Wartet, bis der Inhalt wirklich auf der Platte steht. Windows erlaubt das nur, wenn die Datei zum
/// Schreiben geöffnet ist.
pub fn flush(path: &Path) -> std::io::Result<()> {
    fs::OpenOptions::new().write(true).open(path)?.sync_all()
}

/// Verschlüsselt eine Datei an Ort und Stelle: aus Klartext (`old` ist `None`) oder mit anderem Schlüssel.
pub async fn encrypt_in_place(path: &Path, old: Option<&Secret>, new: &Secret) -> Result<(), String> {
    let temporary = with_suffix(path, ".neu");
    remove_if_present(&temporary)?;
    remove_side_files(&temporary)?;
    if let Err(e) = copy_encrypted(path, old, &temporary, new).await {
        let _ = remove_if_present(&temporary);
        return Err(e.to_string());
    }
    flush(&temporary).map_err(|e| e.to_string())?;
    restrict_access(&temporary);
    fs::rename(&temporary, path).map_err(|e| e.to_string())?;
    remove_side_files(path)
}

/// Kopiert die laufende Datenbank. Solange kopiert wird, kann niemand schreiben, sonst mischte die Kopie
/// zwei Zustände. Eine beschädigte Datenbank wird Byte für Byte kopiert, das ist besser als nichts.
pub async fn copy_consistent(database: &Path, secret: &Secret, target: &Path) -> Result<(), String> {
    let temporary = with_suffix(target, ".neu");
    let copied = if opens(database, secret).await {
        let mut db = connect(database, Some(secret)).await.map_err(|e| e.to_string())?;
        // Was danach noch dazukommt, steht in der WAL-Datei und fehlt nur in dieser Kopie.
        let _ = db.execute("pragma wal_checkpoint(truncate)").await;
        db.execute("begin immediate").await.map_err(|e| e.to_string())?;
        let copied = fs::copy(database, &temporary);
        let _ = db.execute("rollback").await;
        let _ = db.close().await;
        copied
    } else {
        fs::copy(database, &temporary)
    };
    let finished = copied
        .and_then(|_| flush(&temporary))
        .and_then(|()| fs::rename(&temporary, target));
    if finished.is_err() {
        let _ = remove_if_present(&temporary);
    }
    finished.map_err(|e| e.to_string())
}

/// Legt eine Sicherung geprüft und mit dem eigenen Schlüssel neben der Datenbank bereit. `other` ist der
/// Schlüssel, falls sie von einer anderen Installation stammt. `None`: Es passt keiner der beiden.
pub async fn stage(backup: &Path, database: &Path, secret: &Secret, other: Option<&Secret>) -> Result<Option<PathBuf>, String> {
    let staged = with_suffix(database, ".sicherung");
    remove_if_present(&staged)?;
    remove_side_files(&staged)?;
    fs::copy(backup, &staged).map_err(|e| e.to_string())?;

    let prepared = match kind(&staged)? {
        Kind::Missing => Err("Die Sicherung ist leer".to_string()),
        Kind::Plain => encrypt_in_place(&staged, None, secret).await.map(|()| true),
        Kind::Encrypted if opens(&staged, secret).await => Ok(true),
        Kind::Encrypted => {
            // Sicherungen bis 0.2.4 gehören zum selben Code, aber zu einem anderen Schlüssel.
            let mut keys = vec![secret.with_old_salt()];
            keys.extend(other.into_iter().flat_map(|other| [other.clone(), other.with_old_salt()]));
            let mut done = Ok(false);
            for key in &keys {
                if opens(&staged, key).await {
                    done = encrypt_in_place(&staged, Some(key), secret).await.map(|()| true);
                    break;
                }
            }
            done
        }
    };
    let fits = match prepared {
        Ok(true) => check(&staged, secret).await.map(|()| true),
        other => other,
    };
    if fits != Ok(true) {
        let _ = remove_if_present(&staged);
    }
    Ok(fits?.then_some(staged))
}

/// Erst hier verschwindet die alte Datenbank. Sie darf nicht mehr geöffnet sein.
pub fn replace(staged: &Path, database: &Path) -> Result<(), String> {
    remove_side_files(database)?;
    restrict_access(staged);
    fs::rename(staged, database).map_err(|e| e.to_string())
}

async fn check(path: &Path, secret: &Secret) -> Result<(), String> {
    let mut db = connect(path, Some(secret)).await.map_err(|e| e.to_string())?;
    // Eine Kopie im WAL-Modus würde sonst Hilfsdateien hinterlassen.
    let _ = db.execute("pragma journal_mode = delete").await;
    let healthy = is_healthy(&mut db).await.map_err(|e| e.to_string());
    let _ = db.close().await;
    match healthy? {
        true => Ok(()),
        false => Err("Die Sicherung ist beschädigt".to_string()),
    }
}

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RestoreResult {
    Restored,
    /// Die Sicherung braucht einen anderen Wiederherstellungscode.
    OtherKey,
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::secret::Secret;
    use crate::test_folder::TestFolder;

    /// Wie nach einem Absturz: Die letzten Änderungen stehen noch in der WAL-Datei.
    async fn plain_database(path: &Path) {
        let folder = TestFolder::new();
        let original = folder.path().join(DATABASE);
        let mut db = SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&original).create_if_missing(true)).await.unwrap();
        db.execute("pragma journal_mode = wal").await.unwrap();
        db.execute("create table buchungen (id integer primary key, text text not null)").await.unwrap();
        db.execute("insert into buchungen (text) values ('Gehalt'), ('Miete')").await.unwrap();
        db.execute("pragma user_version = 7").await.unwrap();
        for suffix in ["", "-wal"] {
            fs::copy(with_suffix(&original, suffix), with_suffix(path, suffix)).unwrap();
        }
        db.close().await.unwrap();
    }

    async fn texts(path: &Path, secret: &Secret) -> Vec<(String,)> {
        let mut db = connect(path, Some(secret)).await.unwrap();
        sqlx::query_as("select text from buchungen order by id").fetch_all(&mut db).await.unwrap()
    }

    #[tokio::test]
    async fn verschluesselt_ohne_datenverlust() {
        let folder = TestFolder::new();
        let path = folder.path().join(DATABASE);
        let secret = Secret::random().unwrap();
        assert_eq!(kind(&path).unwrap(), Kind::Missing);
        plain_database(&path).await;
        assert_eq!(kind(&path).unwrap(), Kind::Plain);

        encrypt_in_place(&path, None, &secret).await.unwrap();

        assert_eq!(kind(&path).unwrap(), Kind::Encrypted);
        assert_eq!(texts(&path, &secret).await, vec![("Gehalt".to_string(),), ("Miete".to_string(),)]);
        assert!(!fs::read(&path).unwrap().windows(6).any(|w| w == b"Gehalt"));
        assert!(!opens(&path, &Secret::random().unwrap()).await);
        let left: Vec<_> = fs::read_dir(folder.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left, vec![DATABASE]);
    }

    /// Ältere Versionen hinterließen Verwaltungstabellen von SQLite, die in einer frischen Kopie fehlen.
    #[tokio::test]
    async fn verschluesselt_auch_mit_resten_alter_versionen() {
        let folder = TestFolder::new();
        let path = folder.path().join(DATABASE);
        let secret = Secret::random().unwrap();
        plain_database(&path).await;
        let mut db = connect(&path, None).await.unwrap();
        for sql in ["create table alt (id integer primary key autoincrement)", "insert into alt default values", "drop table alt", "analyze"] {
            db.execute(sql).await.unwrap();
        }
        let (left,): (i64,) = sqlx::query_as("select count(*) from sqlite_master where name in ('sqlite_sequence', 'sqlite_stat1')").fetch_one(&mut db).await.unwrap();
        assert_eq!(left, 2);
        db.close().await.unwrap();

        encrypt_in_place(&path, None, &secret).await.unwrap();

        assert_eq!(texts(&path, &secret).await, vec![("Gehalt".to_string(),), ("Miete".to_string(),)]);
    }

    #[tokio::test]
    async fn eine_kaputte_datei_bleibt_unveraendert() {
        let folder = TestFolder::new();
        let path = folder.path().join(DATABASE);
        let broken = [PLAIN_HEADER, &[7u8; 5000]].concat();
        fs::write(&path, &broken).unwrap();
        assert!(encrypt_in_place(&path, None, &Secret::random().unwrap()).await.is_err());
        assert_eq!(fs::read(&path).unwrap(), broken);
    }

    #[tokio::test]
    async fn holt_sicherungen_zurueck() {
        let folder = TestFolder::new();
        let database = folder.path().join(DATABASE);
        let (current, foreign) = (Secret::random().unwrap(), Secret::random().unwrap());
        plain_database(&database).await;
        encrypt_in_place(&database, None, &current).await.unwrap();

        let backup = folder.path().join("thesarium-2026-12-24T10-00-00-000Z.db");
        fs::copy(&database, &backup).unwrap();
        encrypt_in_place(&backup, Some(&current), &foreign).await.unwrap();

        // Ohne passenden Code ändert sich nichts.
        let before = fs::read(&database).unwrap();
        assert_eq!(stage(&backup, &database, &current, None).await.unwrap(), None);
        assert_eq!(fs::read(&database).unwrap(), before);

        let staged = stage(&backup, &database, &current, Some(&foreign)).await.unwrap().unwrap();
        assert_eq!(fs::read(&database).unwrap(), before);
        replace(&staged, &database).unwrap();
        assert_eq!(texts(&database, &current).await.len(), 2);
        assert!(opens(&backup, &foreign).await);

        fs::write(&backup, b"").unwrap();
        assert!(stage(&backup, &database, &current, None).await.is_err());
        assert!(opens(&database, &current).await);
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 2);
    }

    /// Eine kleine Datenbank mit einem Wert, wie sie im Betrieb aussieht (WAL).
    pub async fn encrypted_database(path: &Path, secret: &Secret, value: &str) {
        let options = SqliteConnectOptions::new().filename(path).create_if_missing(true).pragma("key", format!("\"{}\"", secret.database_key()));
        let mut db = SqliteConnection::connect_with(&options).await.unwrap();
        db.execute("pragma journal_mode = wal").await.unwrap();
        db.execute("create table werte (wert text)").await.unwrap();
        sqlx::query("insert into werte values (?1)").bind(value).execute(&mut db).await.unwrap();
        db.close().await.unwrap();
    }

    pub async fn value_of(path: &Path, secret: &Secret) -> String {
        let mut db = connect(path, Some(secret)).await.unwrap();
        let (value,): (String,) = sqlx::query_as("select wert from werte").fetch_one(&mut db).await.unwrap();
        db.close().await.unwrap();
        value
    }

    #[tokio::test]
    async fn kopiert_auch_waehrend_die_app_laeuft() {
        let folder = TestFolder::new();
        let (database, copy) = (folder.path().join(DATABASE), folder.path().join("kopie.db"));
        let secret = Secret::random().unwrap();
        encrypted_database(&database, &secret, "alt").await;

        // Wie die laufende App: eine offene Verbindung, die letzte Änderung steht erst in der WAL-Datei.
        let mut app = connect(&database, Some(&secret)).await.unwrap();
        app.execute("pragma wal_autocheckpoint = 0").await.unwrap();
        app.execute("update werte set wert = 'neu'").await.unwrap();
        copy_consistent(&database, &secret, &copy).await.unwrap();
        assert_eq!(value_of(&copy, &secret).await, "neu");
        app.execute("update werte set wert = 'geht weiter'").await.unwrap();
        app.close().await.unwrap();

        fs::write(&database, b"kaputt").unwrap();
        copy_consistent(&database, &secret, &copy).await.unwrap();
        assert_eq!(fs::read(&copy).unwrap(), b"kaputt");
    }

    /// `testdata/0.2.3.db` ist eine Sicherung im WAL-Modus, geschrieben mit SQLCipher 4.5.7 (SQLite 3.45.3)
    /// aus Thesarium 0.2.3. Sie enthält nur erfundene Zeilen, der Code gehört zu keinem Gerät. Lässt sie sich nach einem
    /// Wechsel der Bibliothek nicht mehr öffnen, kämen Nutzer nach dem Update nicht an ihre Daten. Der Schlüssel ist noch der von damals.
    #[tokio::test]
    async fn oeffnet_und_uebernimmt_daten_aus_0_2_3() {
        let secret = Secret::from_code("070W-3GE1-R70W-3GE1-R70W-3GE1-R7Q1").unwrap();
        let folder = TestFolder::new();
        let (database, backup) = (folder.path().join(DATABASE), folder.path().join("thesarium-2026-12-27T10-00-00-000Z.db"));
        for path in [&database, &backup] {
            fs::write(path, include_bytes!("../testdata/0.2.3.db")).unwrap();
        }
        let old = vec![("Gehalt".to_string(),), ("Miete".to_string(),), ("Strom".to_string(),)];
        assert!(opens(&database, &secret.with_old_salt()).await);
        crate::umzug::take_over(folder.path(), &secret, &[]).await.unwrap();
        check(&database, &secret).await.unwrap();
        assert_eq!(texts(&database, &secret).await, old);

        // Weiterschreiben, sichern und eine alte Sicherung zurückholen.
        let mut db = connect(&database, Some(&secret)).await.unwrap();
        db.execute("insert into buchungen (text) values ('Neu')").await.unwrap();
        db.close().await.unwrap();
        let copy = folder.path().join("kopie.db");
        copy_consistent(&database, &secret, &copy).await.unwrap();
        assert_eq!(texts(&copy, &secret).await.len(), 4);
        let staged = stage(&backup, &database, &secret, None).await.unwrap().unwrap();
        replace(&staged, &database).unwrap();
        assert_eq!(texts(&database, &secret).await, old);
    }

    /// Ohne diese Fassung gilt der Fehler aus https://sqlite.org/wal.html („WAL-reset bug“) wieder.
    #[tokio::test]
    async fn sqlite_ist_neu_genug() {
        let folder = TestFolder::new();
        let path = folder.path().join(DATABASE);
        let secret = Secret::random().unwrap();
        encrypted_database(&path, &secret, "x").await;
        let mut db = connect(&path, Some(&secret)).await.unwrap();
        let (sqlite,): (String,) = sqlx::query_as("select sqlite_version()").fetch_one(&mut db).await.unwrap();
        let (cipher,): (String,) = sqlx::query_as("pragma cipher_version").fetch_one(&mut db).await.unwrap();
        println!("SQLite {sqlite}, SQLCipher {cipher}");
        let parts: Vec<u32> = sqlite.split('.').map(|part| part.parse().unwrap()).collect();
        // Erst ab 3.51.3 ist der Fehler behoben, durch den gleichzeitige Verbindungen die Datei beschädigen konnten.
        assert!(parts >= vec![3, 51, 3], "{sqlite}");
        assert!(!cipher.is_empty());
    }

    /// Ein einzelnes gekipptes Bit weit hinten in der Datei fällt beim bloßen Öffnen nicht auf.
    #[tokio::test]
    async fn erkennt_beschaedigte_dateien_ohne_sie_zu_veraendern() {
        let folder = TestFolder::new();
        let path = folder.path().join("kopie mit leerzeichen & umlaut ü.db");
        let secret = Secret::random().unwrap();
        encrypted_database(&path, &secret, &"viel Text ".repeat(5_000)).await;
        let good = fs::read(&path).unwrap();

        assert!(is_readable(&path, &secret).await);
        assert!(is_intact(&path, &secret).await);
        assert!(!is_readable(&path, &Secret::random().unwrap()).await);
        assert_eq!(fs::read(&path).unwrap(), good);

        // Auf jeder Seite, denn auf welcher der Schaden liegt, entscheidet, wann SQLCipher ihn meldet.
        const PAGE: usize = 4096;
        assert!(good.len() / PAGE > 10);
        for page in 0..good.len() / PAGE {
            let mut damaged = good.clone();
            damaged[page * PAGE + 2_000] ^= 1;
            fs::write(&path, &damaged).unwrap();
            // Beim bloßen Öffnen fällt nur ein Schaden auf der ersten Seite auf.
            assert_eq!(opens(&path, &secret).await, page > 0, "Seite {page}");
            assert!(!is_readable(&path, &secret).await, "Seite {page}");
            assert_eq!(fs::read(&path).unwrap(), damaged);

            // Ebenso bei der laufenden Datenbank und vor dem Zurückholen.
            let other = TestFolder::new();
            let database = other.path().join(DATABASE);
            assert!(stage(&path, &database, &secret, None).await.is_err() || page == 0, "Seite {page}");
            assert!(!other.path().join("thesarium.db.sicherung").exists());
            fs::write(&database, &damaged).unwrap();
            assert!(!is_intact(&database, &secret).await, "Seite {page}");

            // Auch ein neuer Schlüssel macht aus einem Schaden keine gesunde Datei.
            assert!(encrypt_in_place(&path, Some(&secret), &Secret::random().unwrap()).await.is_err(), "Seite {page}");
            assert_eq!(fs::read(&path).unwrap(), damaged);
        }

        fs::write(&path, &good[..good.len() / 2]).unwrap();
        assert!(!is_readable(&path, &secret).await);
        assert!(!is_readable(&folder.path().join("fehlt.db"), &secret).await);
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
    }
}
