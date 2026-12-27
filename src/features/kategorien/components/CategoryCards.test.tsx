import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Category } from "@/db/types";
import { CategoryCards, intoColumns } from "./CategoryCards";

const category = (id: number, name: string, extra: Partial<Category> = {}): Category => ({
  id, name, color: "#8b5cf6", icon: null, direction: "ausgabe", parent_id: 1, is_template: 1, is_system: 0, is_hidden: 0, sort_order: id, is_deleted: 0, template_key: null, ...extra,
});

const main = category(1, "Wohnen", { parent_id: null });
const rent = category(2, "Miete");
const power = category(3, "Strom");
const water = category(4, "Wasser");
const own = category(5, "Schrebergarten", { is_template: 0 });

function show(children: Category[], sums: [number, number][], collapseUnused = true) {
  const onSelect = vi.fn();
  render(<CategoryCards categories={[main, ...children]} groups={[{ main, children }]} sums={new Map(sums)} openCount={0} collapseUnused={collapseUnused} onSelect={onSelect} />);
  return onSelect;
}

it("klappt unbenutzte Unterkategorien ein und auf Wunsch wieder aus", () => {
  const onSelect = show([rent, power, water], [[2, -90000]]);
  expect(screen.getByText("Miete")).toBeTruthy();
  expect(screen.queryByText("Strom")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "2 weitere zeigen" }));
  fireEvent.click(screen.getByRole("button", { name: "Strom" }));
  expect(onSelect).toHaveBeenCalledWith(power);
  fireEvent.click(screen.getByRole("button", { name: "Weniger zeigen" }));
  expect(screen.queryByText("Strom")).toBeNull();
});

it("lässt selbst angelegte Kategorien immer stehen", () => {
  show([power, water, own], []);
  expect(screen.getByRole("button", { name: "Schrebergarten" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "2 weitere zeigen" })).toBeTruthy();
});

it("spricht von Unterkategorien, wenn sonst nichts zu sehen ist", () => {
  show([power, water], []);
  expect(screen.getByRole("button", { name: "2 Unterkategorien zeigen" })).toBeTruthy();
});

it("klappt bei einer Suche nichts ein", () => {
  show([power, water], [], false);
  expect(screen.getByRole("button", { name: "Strom" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /zeigen/ })).toBeNull();
});

it("klappt eine einzelne Unterkategorie nicht ein", () => {
  show([rent, power], [[2, -90000]]);
  expect(screen.getByRole("button", { name: "Strom" })).toBeTruthy();
});

it("verteilt Karten der Reihe nach auf die kürzeste Spalte", () => {
  expect(intoColumns([5, 2, 2, 2, 1], (n) => n, 2)).toEqual([[5, 1], [2, 2, 2]]);
  expect(intoColumns([1, 2, 3], (n) => n, 1)).toEqual([[1, 2, 3]]);
});
