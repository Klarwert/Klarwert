import { describe, expect, it } from "vitest";
import { isEasyToGuess, passwordProblem } from "./passwords";

describe("Passwörter", () => {
  it.each(["12345678", "87654321", "aaaaaaaa", "Passwort1", "Passwort123!", "Thesarium2026", "qwertzuiop", "abcdefgh", "11223344", "hallo1234"])("%s errät man sofort", (password) => {
    expect(isEasyToGuess(password)).toBe(true);
  });

  it.each(["Kaffee Birne Fahrrad", "k7Tq!mP2", "mein hund mag käse", "Zug nach Kassel", "2Rx9vLmq"])("%s ist in Ordnung", (password) => {
    expect(isEasyToGuess(password)).toBe(false);
  });

  it("nennt den Grund, der zuerst zu beheben ist", () => {
    expect(passwordProblem("kurz", "")).toBe("short");
    expect(passwordProblem("12345678", "")).toBe("easy");
    expect(passwordProblem("Zug nach Kassel", "")).toBeNull();
    expect(passwordProblem("Zug nach Kassel", "Zug nach Kiel")).toBe("differs");
    expect(passwordProblem("Zug nach Kassel", "Zug nach Kassel")).toBeNull();
  });
});
