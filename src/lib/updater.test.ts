import { describe, expect, it } from "vitest";
import { isNewerVersion } from "./updater";

describe("isNewerVersion", () => {
  it("vergleicht Zahlen statt Text", () => {
    expect(isNewerVersion("v0.10.0", "0.9.9")).toBe(true);
    expect(isNewerVersion("0.2.0", "0.2.0")).toBe(false);
    expect(isNewerVersion("v0.1.9", "0.2.0")).toBe(false);
    expect(isNewerVersion("v1.0.0", "0.9.9")).toBe(true);
  });
});
