/**
 * `npm run dev:web`: Thesarium im Browser entwickeln, ohne Rust und ohne Tauri.
 *
 * Das Vite-Plugin bildet die nativen Aufrufe nach: SQLite über `node:sqlite` mit einer eigenen
 * Entwicklungsdatenbank (.dev/thesarium.db), Webabrufe mit derselben Freigabeliste wie die echte App
 * (src-tauri/src/http_rules.json) und einen Schlüsselbund, der nur im Speicher liegt. Sperre und
 * Sicherungen sind nachgestellt, die Entwicklungsdatenbank ist unverschlüsselt. Nur für die Entwicklung,
 * nichts davon landet im fertigen Programm.
 *
 * Die Datenbank liegt an einem anderen Ort als die der installierten App. Zum Zurücksetzen `.dev`
 * löschen, ein anderer Pfad geht über die Umgebungsvariable THESARIUM_DEV_DB.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fintsCommands } from "./dev-web-fints.mjs";

const ENDPOINT = "/__thesarium_dev__/invoke";
const root = resolve(import.meta.dirname, "..");
const rules = JSON.parse(readFileSync(resolve(root, "src-tauri/src/http_rules.json"), "utf8"));

/** Übersteht einen Neustart von Vite im selben Prozess, sonst sperrt die alte Verbindung die neue aus. */
const state = (globalThis.__thesariumDevWeb ??= { database: null, vault: {}, alpaca: false, owner: null, lastUse: 0 });
state.protection ??= { password: null, locked: false };
state.protection.renewed ??= 0;
state.scalableApproved ??= false;
state.ownBackupFolder ??= null;

const file = process.env.THESARIUM_DEV_DB ?? resolve(root, ".dev/thesarium.db");

function ensureUnlocked() {
  if (state.protection.locked) throw new Error("Thesarium ist gesperrt");
}

function openDatabase() {
  ensureUnlocked();
  if (state.database) return state.database;
  mkdirSync(dirname(file), { recursive: true });
  state.database = new DatabaseSync(file);
  return state.database;
}

/** Nach so langer Pause gehört eine offene Transaktion zu einem neu geladenen oder geschlossenen Tab. */
const ABANDONED_MS = 3_000;

/** Alle Tabs teilen sich eine Verbindung. Während einer Transaktion warten die anderen. */
async function takeTurn(page) {
  const db = openDatabase();
  while (db.isTransaction && state.owner !== page) {
    if (Date.now() - state.lastUse > ABANDONED_MS) db.exec("rollback");
    else await new Promise((done) => setTimeout(done, 20));
  }
  state.owner = page;
  state.lastUse = Date.now();
}

/** Kennung von `BaseDirectory.Download` in Tauri */
const DOWNLOAD = 7;

/** Alles unter /dev liegt im Ordner .dev, andere Pfade gibt es hier nicht. */
function devPath(path) {
  const target = resolve(root, ".dev", String(path).replace(/^\/dev\/?/, ""));
  if (target !== resolve(root, ".dev") && !target.startsWith(resolve(root, ".dev") + sep)) throw new Error("Pfad außerhalb von .dev");
  return target;
}

const placeholders = (sql) => sql.replace(/\$(\d+)/g, "?$1");
const bindable = (value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value);

function execute({ query, values }) {
  const db = openDatabase();
  if (!values?.length) {
    db.exec(query);
    const [row] = db.prepare("select changes() as changes, last_insert_rowid() as id").all();
    return [row.changes, row.id];
  }
  const info = db.prepare(placeholders(query)).run(...values.map(bindable));
  return [Number(info.changes), Number(info.lastInsertRowid)];
}

function pathMatches(pattern, path) {
  if (/%2f|%5c|\\/i.test(path)) return false;
  const expected = pattern.split("/");
  const actual = path.split("/");
  return expected.length === actual.length && expected.every((e, i) => (e === "*" ? actual[i] !== "" : e === actual[i]));
}

async function httpRequest({ request }) {
  const url = new URL(request.url);
  const allowed =
    url.protocol === "https:" &&
    url.port === "" &&
    rules.some((r) => r.host === url.hostname && r.method === request.method && pathMatches(r.path, url.pathname));
  if (!allowed) throw new Error(`Thesarium darf diese Adresse nicht aufrufen: ${request.method} ${url.hostname}${url.pathname}`);
  const response = await fetch(url, {
    method: request.method,
    headers: { ...request.headers, "User-Agent": "Thesarium" },
    body: request.body ?? undefined,
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  });
  const headers = {};
  for (const name of ["content-type", "retry-after", "x-once-authentication-info"]) {
    const value = response.headers.get(name);
    if (value) headers[name] = value;
  }
  return { status: response.status, headers, body: await response.text() };
}

// --- Sperre, Sicherungen und Entfernen ---------------------------------------------

const DEV_CODE = "KWDE-V000-0000-0000-0000-0000-00DE";
const BACKUPS = "/dev/Thesarium/Backups";
const isRightPassword = (password) => state.protection.password === null || state.protection.password === password;

function listBackups() {
  const folder = devPath(BACKUPS);
  if (!existsSync(folder)) return [];
  const names = readdirSync(folder).filter((name) => /^thesarium-[\dTZ-]+\.db$/.test(name));
  return names.sort().reverse().map((name) => ({ path: `${BACKUPS}/${name}`, name, size: statSync(resolve(folder, name)).size }));
}

function createBackup() {
  openDatabase().exec("pragma wal_checkpoint(truncate)");
  mkdirSync(devPath(BACKUPS), { recursive: true });
  const path = `${BACKUPS}/thesarium-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
  copyFileSync(file, devPath(path));
  return { path, verified: true, copied: state.ownBackupFolder ? true : null };
}

const protection = {
  protection_status: () => ({
    state: state.protection.locked ? "locked" : "ready",
    place: state.protection.password === null ? "keychain" : "password",
    detail: null,
    key_id: state.protection.locked ? null : `0000dev${state.protection.renewed}`,
  }),
  protection_unlock: ({ password, code }) => {
    if (code ? code.replace(/[\s-]/g, "").toUpperCase() !== DEV_CODE.replace(/-/g, "") : !isRightPassword(password)) return "wrong";
    if (code) state.protection.password = null;
    state.protection.locked = false;
    return "ready";
  },
  protection_lock: () => void (state.protection.locked = true),
  protection_set_password: ({ current, next }) => {
    if (!isRightPassword(current)) return false;
    state.protection.password = next;
    return true;
  },
  protection_code: ({ password }) => (isRightPassword(password) ? DEV_CODE : null),
  protection_renew_code: ({ password }) => {
    if (!isRightPassword(password)) return null;
    state.protection.renewed += 1;
    return 0;
  },
  protection_encrypt_old_backups: () => null,
  protection_start_over: () => {
    throw new Error("Im Browser gibt es das nicht.");
  },
  create_backup: createBackup,
  list_backups: listBackups,
  pick_backup: () => listBackups()[0] ?? null,
  restore_backup: ({ path }) => {
    createBackup();
    state.database.close();
    state.database = null;
    copyFileSync(devPath(path), file);
    for (const suffix of ["-wal", "-shm"]) rmSync(file + suffix, { force: true });
    return "restored";
  },
  delete_backups: () => listBackups().forEach(({ path }) => rmSync(devPath(path))),
  backup_folders: () => ({ standard: BACKUPS, chosen: state.ownBackupFolder, available: true }),
  choose_backup_folder: () => Boolean((state.ownBackupFolder = "/dev/Cloud/Thesarium")),
  forget_backup_folder: () => void (state.ownBackupFolder = null),
  // Im Browser gibt es keine Verschlüsselung. Damit sich die Seite ansehen lässt, meldet er trotzdem alles in Ordnung.
  security_check: () => {
    const [newest] = listBackups();
    const checked = newest ? { name: newest.name, readable: true } : null;
    return { encrypted: true, intact: true, backup: checked, copy: state.ownBackupFolder ? checked : null, scalable: "/opt/homebrew/bin/sc" };
  },
  removal_preview: () => [
    { path: "/dev/thesarium.db", size: statSync(file).size, in_documents: false },
    { path: "/dev/Thesarium", size: listBackups().reduce((sum, b) => sum + b.size, 0), in_documents: true },
  ],
  remove_thesarium: () => {
    throw new Error("Im Browser gibt es kein Programm zum Entfernen.");
  },
  show_thesarium_program: () => {
    throw new Error("Im Browser gibt es kein Programm zum Entfernen.");
  },
};

const commands = {
  ...protection,
  "plugin:sql|load": () => {
    openDatabase();
    return "sqlite:thesarium.db";
  },
  "plugin:sql|execute": execute,
  "plugin:sql|select": ({ query, values }) =>
    openDatabase()
      .prepare(placeholders(query))
      .all(...(values ?? []).map(bindable)),
  "plugin:sql|close": () => true,
  "plugin:app|version": () => JSON.parse(readFileSync("package.json", "utf8")).version,
  "plugin:path|resolve_directory": ({ directory }) => (directory === DOWNLOAD ? "/dev/Downloads" : "/dev"),
  "plugin:path|join": ({ paths }) => paths.join("/"),
  "plugin:fs|exists": ({ path }) => existsSync(devPath(path)),
  "plugin:fs|mkdir": ({ path }) => void mkdirSync(devPath(path), { recursive: true }),
  "plugin:fs|read_dir": ({ path }) =>
    existsSync(devPath(path))
      ? readdirSync(devPath(path), { withFileTypes: true }).map((e) => ({ name: e.name, isFile: e.isFile(), isDirectory: e.isDirectory(), isSymlink: false }))
      : [],
  "plugin:fs|stat": ({ path }) => {
    const info = statSync(devPath(path));
    return { isFile: info.isFile(), isDirectory: info.isDirectory(), size: info.size, mtime: Math.round(info.mtimeMs), atime: null, birthtime: null };
  },
  "plugin:fs|read_file": ({ path }) => [...readFileSync(devPath(path))],
  http_request: httpRequest,
  // Wie im nativen Teil lassen sich Schlüssel hinterlegen, aber nicht mehr auslesen.
  vault_overview: () => {
    ensureUnlocked();
    const { enableBanking, comdirect, sessions = {} } = state.vault;
    return {
      enableBanking: enableBanking ? { appId: enableBanking.appId, redirectUrl: enableBanking.redirectUrl } : null,
      comdirect: comdirect ? { usernameEnd: comdirect.username.slice(-3) } : null,
      sessions,
      alpaca: state.alpaca,
      unreadable: false,
    };
  },
  vault_set_enable_banking: ({ access }) => void (state.vault = { ...state.vault, enableBanking: access }),
  vault_set_comdirect: ({ access }) => void (state.vault = { ...state.vault, comdirect: access }),
  vault_set_session: ({ connection, session }) => void (state.vault = { ...state.vault, sessions: { ...state.vault.sessions, [connection]: session ?? undefined } }),
  vault_delete: () => void (state.vault = {}),
  set_api_credential: ({ key, secret }) => void (state.alpaca = Boolean(key && secret)),
  ...fintsCommands,
  // Der Schlüssel ist erfunden. Enable Banking lehnt ihn ab, zum Ansehen des Ablaufs reicht das.
  pick_key_file: () => ({ name: "00000000-0000-0000-0000-000000000000.pem", pem: "-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----\n" }),
  trash_key_file: () => null,
  scalable_program: () => ({ path: "/opt/homebrew/bin/sc", approved: state.scalableApproved }),
  scalable_approve: () => void (state.scalableApproved = true),
};

/** Läuft im Browser vor der App und ersetzt die Tauri-Schnittstelle. */
function browserBridge(endpoint) {
  let callbackId = 0;
  const page = crypto.randomUUID();
  // Ereignisse aus dem nativen Teil gibt es im Browser nicht, abmelden muss trotzdem gehen.
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    plugins: { path: { sep: "/", delimiter: ":" } },
    convertFileSrc: (path) => path,
    transformCallback: () => (callbackId += 1),
    async invoke(command, args) {
      if (command === "plugin:opener|open_url" || command === "open_bank_page") {
        window.open(args.url, "_blank", "noopener");
        return null;
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Thesarium-Dev": "1" },
        body: JSON.stringify({ page, command, args: args instanceof Uint8Array ? {} : args }),
      });
      const { result, error } = await response.json();
      if (error !== undefined) throw error;
      return result;
    },
  };
}

export function thesariumDevWeb() {
  return {
    name: "thesarium-dev-web",
    apply: "serve",
    transformIndexHtml: () => [
      { tag: "script", injectTo: "head-prepend", children: `(${browserBridge.toString()})(${JSON.stringify(ENDPOINT)});` },
    ],
    configureServer(server) {
      server.middlewares.use(ENDPOINT, (req, res) => {
        // Der eigene Header verhindert, dass fremde Webseiten im selben Browser mitreden.
        if (req.method !== "POST" || req.headers["x-thesarium-dev"] !== "1") {
          res.statusCode = 403;
          res.end();
          return;
        }
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
          void (async () => {
            let body;
            try {
              const { page, command, args } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (command.startsWith("plugin:sql|")) await takeTurn(page);
              body = { result: (await commands[command]?.(args ?? {})) ?? null };
            } catch (e) {
              body = { error: e instanceof Error ? e.message : String(e) };
            }
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(body, (_, value) => (typeof value === "bigint" ? Number(value) : value)));
          })();
        });
      });
    },
  };
}
