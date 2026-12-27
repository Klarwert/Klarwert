import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import "@/i18n";
import { ScalableSteps } from "./ScalableSteps";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const PATH = "/opt/homebrew/bin/sc";
let approved: string | null;
const cli = (data: unknown) => ({ exit_code: 0, stdout: JSON.stringify({ data }), stderr: "" });

beforeEach(() => {
  approved = null;
  invoke.mockReset().mockImplementation((command: string, args: { path: string; command: string }) => {
    if (command === "scalable_program") return Promise.resolve({ path: PATH, approved: approved === PATH });
    if (command === "scalable_approve") return Promise.resolve(void (approved = args.path));
    if (approved !== PATH) return Promise.reject(new Error(`program_unconfirmed: ${PATH}`));
    return Promise.resolve(args.command === "whoami" ? cli({ session: { local_read_only: true } }) : cli({ portfolio_id: "p1", result: {} }));
  });
});

it("ruft das Programm erst auf, wenn der Nutzer den Pfad bestätigt hat", async () => {
  const onConnected = vi.fn();
  render(<ScalableSteps onConnected={onConnected} />);
  fireEvent.click(screen.getByRole("button", { name: "Verbindung prüfen" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(PATH);
  expect(invoke).not.toHaveBeenCalledWith("scalable_cli", expect.anything());

  fireEvent.click(screen.getByRole("button", { name: "Ja, dieses Programm verwenden" }));
  await waitFor(() => expect(onConnected).toHaveBeenCalledWith(expect.objectContaining({ provider: "scalable" })));
  expect(invoke).toHaveBeenCalledWith("scalable_approve", { path: PATH });
  expect(screen.queryByRole("alert")).toBeNull();
});
