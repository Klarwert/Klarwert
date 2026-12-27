import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { PageHiddenContext } from "./pageHidden";

it("zeigt das Seitenfenster einer verdeckten Seite nicht, beim Zurück ist es wieder da", () => {
  const onOpenChange = vi.fn();
  const page = (hidden: boolean) => (
    <PageHiddenContext.Provider value={hidden}>
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Miete</SheetTitle>
        </SheetContent>
      </Sheet>
    </PageHiddenContext.Provider>
  );
  const { rerender } = render(page(false));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  rerender(page(true));
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(page(false));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  // Die Seite merkt davon nichts, sonst wäre ihre Auswahl beim Zurück verloren.
  expect(onOpenChange).not.toHaveBeenCalled();
});
