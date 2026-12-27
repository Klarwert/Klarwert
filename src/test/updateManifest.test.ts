import { describe, expect, it } from "vitest";
// @ts-expect-error Das Skript ist reines JavaScript ohne Typen.
import { manifest } from "../../scripts/update-manifest.mjs";

const keyLine = (pair: string, length: number) => Buffer.concat([Buffer.from("Ed"), Buffer.from(pair), Buffer.alloc(length)]).toString("base64");
const PUBLIC_KEY = Buffer.from(`untrusted comment: x\n${keyLine("thesarium", 32)}\n`).toString("base64");
const signed = (name: string, version = "0.3.0", pair = "thesarium") => ({
  name: `${name}.sig`,
  signature: Buffer.from(`untrusted comment: x\n${keyLine(pair, 64)}\ntrusted comment: timestamp:1\tfile:${name}\tversion:${version}\nabc\n`).toString("base64"),
});
const all = ["Thesarium_universal.app.tar.gz", "Thesarium_0.3.0_x64-setup.exe", "Thesarium_0.3.0_amd64.AppImage", "Thesarium_0.3.0_amd64.deb", "Thesarium-0.3.0-1.x86_64.rpm"].map((name) => signed(name));

describe("latest.json", () => {
  it("nennt für jedes System das passende Paket", () => {
    const { version, platforms } = manifest("0.3.0", all, PUBLIC_KEY);
    expect(version).toBe("0.3.0");
    expect(Object.keys(platforms).sort()).toEqual(["darwin-aarch64", "darwin-x86_64", "linux-x86_64-appimage", "linux-x86_64-deb", "linux-x86_64-rpm", "windows-x86_64"]);
    expect(platforms["darwin-x86_64"].url).toBe("https://github.com/Thesarium/Thesarium/releases/download/v0.3.0/Thesarium_universal.app.tar.gz");
  });

  it("bricht ab, wenn ein System fehlt oder eine Unterschrift zu einer anderen Version gehört", () => {
    expect(() => manifest("0.3.0", all.slice(1), PUBLIC_KEY)).toThrow("app.tar.gz");
    expect(() => manifest("0.3.0", [signed("Thesarium_universal.app.tar.gz", "0.2.0"), ...all.slice(1)], PUBLIC_KEY)).toThrow("0.2.0");
  });

  it("bricht ab, wenn die Unterschrift nicht zum Schlüssel in der App passt", () => {
    expect(() => manifest("0.3.0", [signed("Thesarium_universal.app.tar.gz", "0.3.0", "jemand_a"), ...all.slice(1)], PUBLIC_KEY)).toThrow("anderen Schlüssel");
    expect(() => manifest("0.3.0", all, "")).toThrow("anderen Schlüssel");
  });
});
