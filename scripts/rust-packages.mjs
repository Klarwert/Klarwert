import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Alle Rust-Pakete, die auf irgendeinem der drei Systeme in Thesarium stecken, ohne die eigenen. */
export function rustPackages() {
  const manifest = fileURLToPath(new URL("../src-tauri/Cargo.toml", import.meta.url));
  const output = execFileSync("cargo", ["metadata", "--locked", "--format-version", "1", "--manifest-path", manifest], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(output).packages.filter((p) => p.source !== null);
}
