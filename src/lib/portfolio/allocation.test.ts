import { describe, expect, it } from "vitest";
import { groupAccounts } from "./allocation";

const account = (id: number, account_type: "giro" | "tagesgeld" | "depot" | "kreditkarte" | "darlehen") => ({ id, kind: "account" as const, account_type, valuable_type: null });
const valuable = (id: number, valuable_type: "bargeld" | "sonstiges") => ({ id, kind: "valuable" as const, account_type: null, valuable_type });

describe("groupAccounts", () => {
  it("fasst gleiche Arten zusammen, das größte Konto zuerst", () => {
    const groups = groupAccounts(
      [account(1, "giro"), valuable(2, "bargeld"), account(3, "depot"), valuable(4, "sonstiges"), account(5, "tagesgeld")],
      new Map([[1, 100], [2, 300], [3, 5000], [4, 700], [5, 900]]),
    );
    expect(groups.map((g) => [g.group, g.assets.map((a) => a.id), g.cents])).toEqual([
      ["cash", [2, 1], 400],
      ["savings", [5], 900],
      ["depots", [3], 5000],
      ["valuables", [4], 700],
    ]);
  });

  it("zählt überzogene Konten und Kredite als Schulden, auch ohne bekannten Stand", () => {
    const groups = groupAccounts([account(1, "kreditkarte"), account(2, "darlehen"), account(3, "giro")], new Map([[1, -250], [3, 10]]));
    expect(groups.map((g) => [g.group, g.assets.map((a) => a.id), g.cents])).toEqual([
      ["cash", [3], 10],
      ["debt", [1, 2], -250],
    ]);
  });
});
