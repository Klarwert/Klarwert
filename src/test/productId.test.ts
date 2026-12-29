import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");

/**
 * Die Registriernummer für FinTS darf laut Deutscher Kreditwirtschaft nicht im öffentlichen Quelltext stehen.
 * Sie besteht aus 25 Ziffern und Großbuchstaben von A bis F (docs/adr/012-fints.md).
 */
it("im Projekt steht keine Registriernummer", () => {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8" }).split("\0");
  const readable = files.filter((name) => name && !/\.(png|icns|ico|xlsx|webp|jpe?g)$/.test(name));
  const found = readable.filter((name) => {
    try {
      const text = readFileSync(path.join(root, name), "utf8");
      // Reine Ziffernfolgen sind Kontonummern oder Beträge aus Tests.
      return (text.match(/(?<![0-9A-Za-z+/=_-])[0-9A-F]{25}(?![0-9A-Za-z+/=_-])/g) ?? []).some((hit) => /[A-F]/.test(hit) && /\d/.test(hit));
    } catch {
      return false;
    }
  });
  expect(found, "Diese Dateien enthalten etwas, das wie die Nummer aussieht. Sie gehört nur in das Geheimnis FINTS_PRODUCT_ID.").toEqual([]);
});
