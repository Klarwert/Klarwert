import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { checkSystemNotifications } from "@/db/repositories/notifications";

/** Prüft neu, was zu melden ist. Was inzwischen erledigt ist, verschwindet aus der Glocke und von der Übersicht. */
export function useRefreshNotifications(): () => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await checkSystemNotifications();
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    void queryClient.invalidateQueries({ queryKey: ["notifications-unread"] });
  }, [queryClient]);
}
