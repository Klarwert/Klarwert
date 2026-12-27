// Schreibt nach bom.json, welche fremden Pakete in Thesarium stecken: die der Oberfläche und die des nativen Teils.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { rustPackages } from "./rust-packages.mjs";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const bom = JSON.parse(execFileSync(npm, ["sbom", "--sbom-format", "cyclonedx", "--omit", "dev"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const rust = rustPackages().map(({ name, version, license, description }) => {
  const purl = `pkg:cargo/${name}@${version}`;
  return { "bom-ref": purl, type: "library", name, version, ...(description && { description: description.trim() }), purl, ...(license && { licenses: [{ expression: license.replace(/\s*\/\s*/g, " OR ") }] }) };
});
bom.components.push(...rust);
writeFileSync("bom.json", JSON.stringify(bom, null, 2) + "\n");
console.log(`✓ bom.json nennt ${bom.components.length} Pakete, davon ${rust.length} aus Rust.`);
