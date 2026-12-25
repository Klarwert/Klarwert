import { hideAmountsInText } from "@/lib/money";
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, AlertTriangle, Bell, Check, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  archiveNotification,
  checkSystemNotifications,
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/db/repositories/notifications";
import type { NotificationItem, NotificationPriority } from "@/db/types";
import { useTranslation } from "react-i18next";
import { formatDate, timestampToIsoDate, timestampToTime } from "@/lib/dates";
import { useSettingsStore } from "@/stores/settingsStore";
import { useOpenNotification } from "./useOpenNotification";

function PriorityIcon({ priority }: { priority: NotificationPriority }) {
  if (priority === "critical") return <AlertCircle className="size-4 shrink-0 text-negative" />;
  if (priority === "warning") return <AlertTriangle className="size-4 shrink-0 text-warning" />;
  return <Info className="size-4 shrink-0 text-brand" />;
}

export function NotificationBellPopover() {
  const { t } = useTranslation("benachrichtigungen");
  const dateDisplayFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const queryClient = useQueryClient();
  const openNotification = useOpenNotification();

  // Trigger system notification check on mount
  useEffect(() => {
    void checkSystemNotifications().then(() => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications-unread"] });
    });
  }, [queryClient]);

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => listNotifications(30),
  });

  const { data: unreadCount = 0 } = useQuery({
    queryKey: ["notifications-unread"],
    queryFn: getUnreadNotificationCount,
  });

  async function handleNotificationClick(item: NotificationItem) {
    if (!item.is_read) {
      await markNotificationRead(item.id);
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications-unread"] });
    }
    openNotification(item);
  }

  async function handleMarkAllRead() {
    await markAllNotificationsRead();
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    void queryClient.invalidateQueries({ queryKey: ["notifications-unread"] });
  }

  async function handleArchive(e: React.MouseEvent, id: number) {
    e.stopPropagation();
    await archiveNotification(id);
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    void queryClient.invalidateQueries({ queryKey: ["notifications-unread"] });
  }

  const displayCount = unreadCount > 9 ? "9+" : String(unreadCount);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={`${t('title')}, ${unreadCount}`}
        >
          <Bell className="size-4" />
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-negative text-[10px] font-bold text-white">
              {displayCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] p-0 shadow-lg">
        <div className="flex items-center justify-between border-b border-border p-3">
          <h3 className="text-sm font-semibold text-ink">{t('title')}</h3>
          {unreadCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto p-0 text-xs text-subtle hover:text-ink"
              onClick={() => void handleMarkAllRead()}
            >
              <Check className="size-3" /> {t('markAllRead')}
            </Button>
          )}
        </div>

        <div className="max-h-[340px] overflow-y-auto divide-y divide-border">
          {notifications.length === 0 ? (
            <div className="p-6 text-center text-sm text-subtle">{t('none')}</div>
          ) : (
            notifications.map((item) => (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                onClick={() => void handleNotificationClick(item)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void handleNotificationClick(item);
                  }
                }}
                className={`group flex items-start gap-3 p-3 transition-colors hover:bg-fill cursor-pointer ${
                  !item.is_read ? "bg-fill/50 font-medium" : "text-subtle"
                }`}
              >
                <PriorityIcon priority={item.priority} />
                <div className="min-w-0 flex-1">
                  <p className={`text-xs ${!item.is_read ? "text-ink font-semibold" : "text-subtle"}`}>
                    {hideAmountsInText(item.message)}
                  </p>
                  <span className="mt-1 block text-[10px] text-subtle/70">
                    {item.created_at
                      ? `${formatDate(timestampToIsoDate(item.created_at), dateDisplayFormat)} ${timestampToTime(item.created_at)}`
                      : ""}
                  </span>
                </div>
                <button
                  type="button"
                  title={t('archive')}
                  onClick={(e) => void handleArchive(e, item.id)}
                  className="opacity-0 group-hover:opacity-100 text-xs text-subtle hover:text-ink p-1"
                >
                  ✕
                </button>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
