import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSyncStore } from "@/stores/syncStore";
import { needsAttention, useLastSyncText } from "./ConnectionList";
import { useBankConnections } from "./useSync";
import { useUpdateAll } from "./useUpdateAll";

/** Ein Klick holt alles: Banken, Kurse und neue Dateien. */
export function UpdateButton() {
  const { t } = useTranslation("sync");
  const { data: connections } = useBankConnections();
  const busy = useSyncStore((s) => s.updating || s.running.length > 0);
  const updateAll = useUpdateAll();
  const lastSyncText = useLastSyncText();
  const attention = connections?.some(needsAttention) ?? false;
  const last = connections?.map((c) => c.last_sync_at).reduce<string | null>((latest, at) => (at && at > (latest ?? "") ? at : latest), null);
  const label = [t(attention ? "button.attention" : "button.update"), last && lastSyncText(last)].filter(Boolean).join(" · ");

  return (
    <Button variant="ghost" size="icon" className="relative" aria-label={label} title={label} disabled={busy} onClick={() => void updateAll()}>
      <RefreshCw className={cn("size-4", busy && "animate-spin")} />
      {attention && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-negative" />}
    </Button>
  );
}
