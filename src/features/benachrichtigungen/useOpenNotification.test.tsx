import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { NotificationItem } from "@/db/types";
import { useNavigationStore } from "@/stores/navigationStore";
import { useOpenNotification } from "./useOpenNotification";

const markNotificationRead = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/db/repositories/notifications", () => ({ markNotificationRead }));

const item = (is_read: 0 | 1) => ({ id: 7, type: "contract_detected", is_read, ref_id: null, message: "2 neue Verträge erkannt" }) as NotificationItem;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;

beforeEach(() => vi.clearAllMocks());

it("führt zur passenden Seite und merkt sich die Meldung als gelesen", async () => {
  const { result } = renderHook(() => useOpenNotification(), { wrapper });
  await act(async () => {
    result.current(item(0));
    await Promise.resolve();
  });
  expect(useNavigationStore.getState().currentPage).toBe("vertraege");
  expect(markNotificationRead).toHaveBeenCalledExactlyOnceWith(7);
});

it("schreibt nichts, wenn die Meldung schon gelesen ist", async () => {
  const { result } = renderHook(() => useOpenNotification(), { wrapper });
  await act(async () => {
    result.current(item(1));
    await Promise.resolve();
  });
  expect(markNotificationRead).not.toHaveBeenCalled();
});
