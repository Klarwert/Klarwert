import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n";
import type { ProtectionStatus } from "@/lib/protection";
import { LockScreen } from "./LockScreen";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const status = (state: ProtectionStatus["state"], detail: string | null = null): ProtectionStatus => ({ state, place: "password", detail, key_id: null });
const onRetry = vi.fn();

beforeEach(() => {
  invoke.mockReset();
  onRetry.mockReset();
});

it("öffnet nur mit dem richtigen Passwort und sagt sonst, was los ist", async () => {
  invoke.mockImplementation((_command: string, args: { password?: string }) => Promise.resolve(args.password === "richtig hier" ? "ready" : "wrong"));
  render(<LockScreen status={status("locked")} onRetry={onRetry} />);
  const field = screen.getByLabelText("App-Passwort");
  fireEvent.change(field, { target: { value: "falsch" } });
  fireEvent.click(screen.getByRole("button", { name: "Entsperren" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Das Passwort stimmt nicht.");
  expect(onRetry).not.toHaveBeenCalled();

  fireEvent.change(field, { target: { value: "richtig hier" } });
  fireEvent.click(screen.getByRole("button", { name: "Entsperren" }));
  await waitFor(() => expect(onRetry).toHaveBeenCalledOnce());
});

it("bietet bei vergessenem Passwort den Wiederherstellungscode an", async () => {
  invoke.mockResolvedValue("ready");
  render(<LockScreen status={status("locked")} onRetry={onRetry} />);
  fireEvent.click(screen.getByRole("button", { name: "Passwort vergessen?" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "abcd" } });
  fireEvent.click(screen.getByRole("button", { name: "Entsperren" }));
  await waitFor(() => expect(onRetry).toHaveBeenCalledOnce());
  expect(invoke).toHaveBeenCalledWith("protection_unlock", expect.objectContaining({ code: expect.stringMatching(/abcd/i) as string }));
});
