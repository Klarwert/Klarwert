import { expect, it } from "vitest";
import { findRecoveryCode } from "./protection";
import de from "@/locales/de/schutz.json";
import en from "@/locales/en/schutz.json";

const CODE = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23ME";

it("findet den Code in der gespeicherten Datei, in beiden Sprachen", () => {
  for (const text of [de.code.fileText, en.code.fileText]) expect(findRecoveryCode(text.replace("{{code}}", CODE))).toBe(CODE);
});

it("findet ihn auch klein geschrieben und zwischen anderem Text", () => {
  expect(findRecoveryCode(`Notiz: ${CODE.toLowerCase()} (Thesarium)`)).toBe(CODE);
  expect(findRecoveryCode("DE89 3704 0044 0532 0130 00")).toBeNull();
});
