import { expect, it } from "vitest";
import { splitAmount } from "./useColumnVisibility";

it("teilt Beträge auf Ausgang und Eingang auf, ohne Vorzeichen", () => {
  expect([splitAmount(-1234, "outflow"), splitAmount(-1234, "inflow")]).toEqual([1234, null]);
  expect([splitAmount(5000, "outflow"), splitAmount(5000, "inflow")]).toEqual([null, 5000]);
  expect([splitAmount(0, "outflow"), splitAmount(0, "inflow")]).toEqual([null, null]);
});
