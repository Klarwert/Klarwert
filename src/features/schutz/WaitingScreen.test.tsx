import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/i18n";
import { WaitingScreen } from "./WaitingScreen";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("erklärt die Frage nach dem Schlüsselbund erst, wenn der Start hängt", () => {
  render(<WaitingScreen forKey />);
  expect(screen.queryByRole("status")).toBeNull();
  act(() => void vi.advanceTimersByTime(1_000));
  expect(screen.getByRole("status")).toHaveTextContent("Schlüsselbund");
});

it("nennt den Schlüsselbund nicht, wenn die Datenbank schon offen ist", () => {
  render(<WaitingScreen forKey={false} />);
  act(() => void vi.advanceTimersByTime(1_000));
  expect(screen.getByRole("status")).not.toHaveTextContent("Schlüsselbund");
});
