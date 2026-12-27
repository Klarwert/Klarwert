import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/i18n";
import { amountLimit, DetailFilterModal, EMPTY_DETAIL_FILTER } from "./DetailFilterModal";

vi.mock("@/components/FilterMenu", () => ({ useAccountAndPerson: () => [] }));
vi.mock("@/components/CategorySelect", () => ({ CategorySelect: () => null }));
vi.mock("@/hooks/useTags", () => ({ useTags: () => ({ data: [] }) }));
vi.mock("@/hooks/useSparzwecke", () => ({ useSparzwecke: () => ({ data: [] }) }));

function apply(min: string, max: string) {
  const onApply = vi.fn();
  render(<DetailFilterModal open initial={EMPTY_DETAIL_FILTER} onOpenChange={() => undefined} onApply={onApply} />);
  fireEvent.change(screen.getByLabelText("Betrag Min"), { target: { value: min } });
  fireEvent.change(screen.getByLabelText("Betrag Max"), { target: { value: max } });
  fireEvent.click(screen.getByRole("button", { name: "Anwenden" }));
  return onApply.mock.calls[0][0] as typeof EMPTY_DETAIL_FILTER;
}

it("versteht Beträge mit Komma und Tausenderpunkt, in ganzen Cent", () => {
  expect(amountLimit("12,50")).toBe(1250);
  expect(amountLimit("-1.234,56")).toBe(-123456);
  expect(amountLimit("0,29")).toBe(29);
  expect(amountLimit("")).toBeUndefined();
  expect(amountLimit("abc")).toBeUndefined();
});

it("tauscht vertauschte Grenzen auch bei Beträgen mit Komma", () => {
  expect(apply("100,5", "12,50")).toMatchObject({ amountMin: "12,50", amountMax: "100,50" });
});

it("lässt eine unlesbare Grenze weg, statt nach ihr zu filtern", () => {
  expect(apply("abc", "1200")).toMatchObject({ amountMin: "", amountMax: "1.200,00" });
});
