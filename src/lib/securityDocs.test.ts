import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { reportUrl, rulesFileUrl, rulesIssueUrl } from "@/lib/contribute";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const docs = read("docs/sicherheit.md");

/** Wer eine Adresse freischaltet, muss sie auch erklären. */
it("nennt jede Adresse, mit der Thesarium sprechen darf", () => {
  const rules = JSON.parse(read("src-tauri/src/http_rules.json")) as { host: string }[];
  const config = JSON.parse(read("src-tauri/tauri.conf.json")) as { app: { security: { csp: Record<string, string> } }; plugins: { updater: { endpoints: string[] } } };
  const fromWindow = config.app.security.csp["connect-src"].match(/https:\/\/[^\s]+/g) ?? [];
  const hosts = new Set([...rules.map((r) => r.host), ...[...fromWindow, ...config.plugins.updater.endpoints].map((url) => new URL(url).hostname)]);
  const explained = new Set([...docs.matchAll(/^\| `([a-z0-9.]+)` \|/gm)].map((m) => m[1]));
  expect([...explained].sort()).toEqual([...hosts].sort());
});

it("öffnet im Browser nur Seiten, die einzeln freigeschaltet sind", () => {
  const { permissions } = JSON.parse(read("src-tauri/capabilities/default.json")) as { permissions: (string | { identifier: string; allow: { url: string }[] })[] };
  const opener = permissions.find((p) => typeof p === "object" && p.identifier === "opener:allow-open-url") as { allow: { url: string }[] };
  const allowed = opener.allow.map(({ url }) => url);
  // Der Stern steht auch für „/“. Im Namen des Servers ließe er fremde Seiten zu.
  expect(allowed.filter((url) => !/^https:\/\/[a-z0-9.-]+\/[^*]*\*?$/.test(url))).toEqual([]);

  const source = globSync("src/**/*.{ts,tsx}").filter((file) => !file.includes(".test.")).map((file) => read(file)).join("\n");
  const names = new Set([...source.matchAll(/openUrl\(([A-Z_]+)\)/g)].map((m) => m[1]));
  const fixed = [...names].map((name) => new RegExp(`const ${name} = "(https:[^"]+)"`).exec(source)?.[1] ?? name);
  expect(fixed.length).toBeGreaterThan(6);
  const opened = [...fixed, reportUrl("bug", "Text", "1.0.0"), rulesIssueUrl("Titel", "Text"), rulesFileUrl("merchants", "laden", {})];
  const fits = (url: string) => allowed.some((pattern) => (pattern.endsWith("*") ? url.startsWith(pattern.slice(0, -1)) : url === pattern));
  expect(opened.filter((url) => !fits(url))).toEqual([]);
});

it("verweist nur auf Tests, die es gibt", () => {
  const native = ["backups", "bank_login", "database_file", "http", "key_file", "protection", "scalable", "vault", "fints/message", "fints/mod"].map((name) => read(`src-tauri/src/${name}.rs`)).join("\n");
  const section = docs.slice(docs.indexOf("## Angriffe"), docs.indexOf("## Bauen"));
  const names = [...section.matchAll(/`([a-z0-9]+(?:_[a-z0-9]+)+)`/g)].map((m) => m[1]);
  expect(names.length).toBeGreaterThan(8);
  expect(names.filter((name) => !native.includes(`fn ${name}()`))).toEqual([]);
});
