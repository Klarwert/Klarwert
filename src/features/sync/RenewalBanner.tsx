import { useState } from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSyncStore } from "@/stores/syncStore";
import { daysUntilExpiry, renewTarget } from "./ConnectionList";
import { parseLastError, useBankConnections, useSyncErrorText } from "./useSync";

/** So früh erinnern, dass man noch in Ruhe dazu kommt. */
const NOTICE_DAYS = 7;

/** Banken verlangen alle paar Monate eine neue Anmeldung. Der Hinweis führt direkt dorthin, bevor Buchungen fehlen. */
export function RenewalBanner() {
  const { t } = useTranslation("sync");
  const { data: connections } = useBankConnections();
  const requestRenewals = useSyncStore((s) => s.requestRenewals);
  const errorText = useSyncErrorText();
  const [dismissed, setDismissed] = useState<number[]>([]);

  const due = (connections ?? []).filter((c) => {
    const days = daysUntilExpiry(c);
    return !dismissed.includes(c.id) && (c.status === "expired" || (days !== null && days <= NOTICE_DAYS));
  });
  if (due.length === 0) return null;

  const [first] = due;
  const days = daysUntilExpiry(first);
  const reason = parseLastError(first.last_error)?.code;
  const text =
    due.length > 1
      ? t("banner.several", { names: due.map((c) => c.name).join(", ") })
      : first.status === "expired" && (reason === "program_unconfirmed" || reason === "vault_unreadable")
        ? errorText(reason)
        : first.status === "expired" || days === null || days < 0
          ? t("banner.expired", { name: first.name })
          : t("banner.soon", { name: first.name, count: days });

  return (
    <div className="px-4 pt-2 lg:px-8">
      <div role="status" className="mx-auto flex max-w-[1240px] items-center gap-3 rounded-control bg-brand/10 py-2 pl-4 pr-2 text-sm text-ink">
        <KeyRound className="size-4 shrink-0 text-brand" aria-hidden="true" />
        <p className="min-w-0 flex-1">{text}</p>
        <Button size="sm" onClick={() => requestRenewals(due.map(renewTarget))}>
          {t("list.renew")}
        </Button>
        <Button variant="ghost" size="icon" aria-label={t("banner.later")} title={t("banner.later")} onClick={() => setDismissed([...dismissed, ...due.map((c) => c.id)])}>
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}
