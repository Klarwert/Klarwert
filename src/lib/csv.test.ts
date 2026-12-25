import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";

describe("toCsv", () => {
  it("setzt Texte mit Trennzeichen in Anführungszeichen", () => {
    expect(toCsv(["a", "b"], [['x;"y"', "1,50"]])).toBe('a;b\r\n"x;""y""";1,50');
  });
  it("entschärft Formeln, lässt negative Beträge aber in Ruhe", () => {
    expect(toCsv(["a"], [["=1+1"], ["@SUM(A1)"], ["-12,50"], ["+3"], ["-cmd"]])).toBe("a\r\n'=1+1\r\n'@SUM(A1)\r\n-12,50\r\n+3\r\n'-cmd");
  });
});
