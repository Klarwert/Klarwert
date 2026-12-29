import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error Das Skript ist reines JavaScript ohne Typen.
import { changePassword, isKeyFor, sign, verify } from "../../scripts/minisign.mjs";

const PASSWORD = "nur für diesen Test";
const PACKAGE = "Thesarium_9.9.9_amd64.deb";
const root = path.resolve(import.meta.dirname, "../..");
const release = readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8");
let folder = "";

/** Das Original, an dem sich unser Format messen muss */
const tauri = (...args: string[]) => execFileSync(process.execPath, [path.join(root, "node_modules/@tauri-apps/cli/tauri.js"), "signer", ...args], { cwd: folder, stdio: ["ignore", "pipe", "ignore"] });
const read = (name: string) => readFileSync(path.join(folder, name), "utf8").trim();
const decode = (encoded: string) => Buffer.from(encoded, "base64").toString("utf8").split("\n");

beforeAll(() => {
  folder = mkdtempSync(path.join(tmpdir(), "thesarium-schluessel-"));
  tauri("generate", "--ci", "--password", PASSWORD, "--write-keys", "probe.key");
  tauri("generate", "--ci", "--password", "", "--write-keys", "fremd.key");
  writeFileSync(path.join(folder, PACKAGE), "Inhalt des Pakets");
  tauri("sign", "--private-key-path", "probe.key", "--password", PASSWORD, "--app-version", "9.9.9", PACKAGE);
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("Unterschriften für Updates", () => {
  const data = Buffer.from("Inhalt des Pakets");

  it("haben denselben Aufbau wie die von Tauri", () => {
    const original = decode(read(`${PACKAGE}.sig`));
    const time = new Date(Number(/timestamp:(\d+)/.exec(original[2])![1]) * 1000);
    const own = decode(sign(data, PACKAGE, "9.9.9", read("probe.key"), PASSWORD, time));
    expect(own).toHaveLength(original.length);
    expect([own[0], own[2]]).toEqual([original[0], original[2]]);
    // Vor der eigentlichen Unterschrift stehen Verfahren und Nummer des Schlüssels.
    const start = (line: string) => Buffer.from(line, "base64").subarray(0, 10).toString("hex");
    expect(start(own[1])).toBe(start(original[1]));
  });

  it("gelten nur für genau diesen Inhalt, diese Angaben und diesen Schlüssel", () => {
    const signature = sign(data, PACKAGE, "9.9.9", read("probe.key"), PASSWORD);
    expect(verify(data, signature, read("probe.key.pub"))).toBe(true);
    expect(verify(data, read(`${PACKAGE}.sig`), read("probe.key.pub"))).toBe(true);
    expect(verify(Buffer.from("anderer Inhalt"), signature, read("probe.key.pub"))).toBe(false);
    expect(verify(data, signature, read("fremd.key.pub"))).toBe(false);
    const older = Buffer.from(decode(signature).join("\n").replace("version:9.9.9", "version:9.9.8")).toString("base64");
    expect(verify(data, older, read("probe.key.pub"))).toBe(false);
  });

  it("überstehen ein neues Passwort: Der öffentliche Teil bleibt gleich, und Tauri öffnet den Schlüssel", () => {
    const protectedKey = changePassword(read("fremd.key"), "", PASSWORD);
    expect(isKeyFor(protectedKey, PASSWORD, read("fremd.key.pub"))).toBe(true);
    expect(() => isKeyFor(protectedKey, "", read("fremd.key.pub"))).toThrow("Passwort");
    writeFileSync(path.join(folder, "neu.key"), protectedKey);
    writeFileSync(path.join(folder, "neu.bin"), data);
    tauri("sign", "--private-key-path", "neu.key", "--password", PASSWORD, "--app-version", "1.0.0", "neu.bin");
    expect(verify(data, read("neu.bin.sig"), read("fremd.key.pub"))).toBe(true);
  });
});

describe("Release-Ablauf", () => {
  const jobs = Object.fromEntries(release.slice(release.indexOf("\njobs:")).split(/\n(?= {2}[a-z-]+:\n)/).slice(1).map((job) => [/^ {2}([a-z-]+):/.exec(job)![1], job]));

  it("gibt den Schlüssel nur dem Job, der auf die Freigabe wartet und keine fremden Pakete lädt", () => {
    const withKey = Object.keys(jobs).filter((name) => /secrets\.TAURI_SIGNING_PRIVATE_KEY(?:_PASSWORD)? \}\}/.test(jobs[name]));
    expect(withKey).toEqual(["sign"]);
    expect(jobs.sign).toContain("environment: release");
    expect(jobs.sign).not.toMatch(/npm |npx |vite|tauri-action/);
    expect(jobs.sign).toContain("contents: read");
  });

  it("veröffentlicht erst, wenn sich genau diese Dateien installieren ließen, und danach ändert sich nichts mehr", () => {
    expect(jobs.installation).toMatch(/needs: sign\n.*installation\.yml\n.*\n {6}artifact: signiert/s);
    expect(jobs["publish-release"]).toContain("needs: [prepare, installation]");
    const steps = ["name: latest", "--draft --title", "gh release upload", "--draft=false"].map((text) => jobs["publish-release"].indexOf(text));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps[0]).toBeGreaterThan(0);
    expect(Object.keys(jobs).filter((name) => jobs[name].includes("contents: write"))).toEqual(["publish-release"]);
  });

  it("lässt den Job mit fremdem Code nur lesen", () => {
    expect(jobs.build).toContain("npm ci");
    expect(jobs.build).not.toMatch(/permissions:|environment:/);
    expect(release).toMatch(/\npermissions:\n {2}contents: read\n/);
  });

  it("gibt ihm nur die Registriernummer für FinTS, und die erst nach dem Bau der Oberfläche", () => {
    const steps = jobs.build.split(/\n {6}- /);
    expect(new Set([...jobs.build.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]))).toEqual(new Set(["FINTS_PRODUCT_ID"]));
    const withNumber = steps.filter((step) => step.includes("secrets."));
    expect(withNumber.map((step) => /^name: (.*)$/m.exec(step)?.[1])).toEqual(["Build Tauri app", "Check that the registration number is not readable"]);
    for (const step of withNumber) expect(step).not.toMatch(/npm |vite/);
    // Sonst baute Tauri die Oberfläche noch einmal, diesmal mit der Nummer in der Umgebung.
    expect(JSON.parse(readFileSync(path.join(root, "src-tauri/tauri.release.conf.json"), "utf8")).build.beforeBuildCommand).toBe("");
    expect(jobs.build.indexOf("run: npm run build")).toBeLessThan(jobs.build.indexOf("npx tauri build"));
  });

  it("legt nie aus Versehen einen neuen Schlüssel an, wenn die Datei fehlt", () => {
    const config = path.join(root, "src-tauri/tauri.conf.json");
    const before = readFileSync(config, "utf8");
    const run = spawnSync(process.execPath, [path.join(root, "scripts/update-key.mjs")], { env: { ...process.env, HOME: folder, USERPROFILE: folder }, input: "", encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("thesarium-mit-passwort.key");
    expect(run.stdout).not.toContain("Neues Passwort");
    expect(readFileSync(config, "utf8")).toBe(before);
  });

  // Daran scheiterte der erste Probelauf: In der Bash fehlt OpenSSL unter Windows ein Teil von Perl, und neben den Paketen lagen fremde Programme.
  it("baut nicht in der Bash und sammelt nur eigene Pakete ein", () => {
    const build = jobs.build.split("- name: ").find((step) => step.startsWith("Build Tauri app"));
    expect(build).toContain("npx tauri build");
    expect(build).not.toContain("shell: bash");
    expect(jobs.build).toContain("-type f -name 'Thesarium*'");
  });
});
