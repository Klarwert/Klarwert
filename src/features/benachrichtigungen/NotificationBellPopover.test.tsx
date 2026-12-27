import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@/i18n";
import { useNavigationStore } from "@/stores/navigationStore";
import { NotificationBellPopover } from "./NotificationBellPopover";

vi.mock("@/db/repositories/notifications", () => ({
  listNotifications: () => Promise.resolve([{ id: 7, type: "contract_detected", priority: "info", is_read: 0, ref_id: null, message: "2 neue Verträge erkannt", created_at: null }]),
  getUnreadNotificationCount: () => Promise.resolve(1),
  markNotificationRead: () => Promise.resolve(),
  markAllNotificationsRead: vi.fn(),
  archiveNotification: vi.fn(),
}));
vi.mock("./useRefreshNotifications", () => ({ useRefreshNotifications: () => () => Promise.resolve() }));

it("führt mit einem Klick zur passenden Seite und macht ihr Platz", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NotificationBellPopover />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Benachrichtigungen/ }));
  fireEvent.click(await screen.findByText("2 neue Verträge erkannt"));
  expect(useNavigationStore.getState().currentPage).toBe("vertraege");
  await waitFor(() => expect(screen.queryByText("2 neue Verträge erkannt")).toBeNull());
});
