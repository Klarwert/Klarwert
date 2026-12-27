import { useTranslation } from "react-i18next";
import { ArrowDownToLine, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useImportStore } from "@/stores/importStore";
import { useSyncStore } from "@/stores/syncStore";
import { needsAttention, useLastSyncText } from "./ConnectionList";
import { useBankConnections } from "./useSync";
import { useUpdateAll } from "./useUpdateAll";

const ITEM = "items-start gap-3 rounded-[8px] px-3 py-2.5 [&>svg]:mt-0.5";

/** Der eine Knopf für neue Daten: sofort alles holen, oder etwas Neues verbinden und einlesen. */
export function DataMenu() {
  const { t } = useTranslation(["sync", "app"]);
  const { data: connections } = useBankConnections();
  const busy = useSyncStore((s) => s.updating || s.running.length > 0);
  const openImport = useImportStore((s) => s.setDialogOpen);
  const updateAll = useUpdateAll();
  const lastSyncText = useLastSyncText();
  const attention = connections?.some(needsAttention) ?? false;
  const last = connections?.map((c) => c.last_sync_at).reduce<string | null>((latest, at) => (at && at > (latest ?? "") ? at : latest), null);
  const label = [t("app:common.import"), attention && t("menu.attention")].filter(Boolean).join(" · ");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" className="relative ml-1.5" aria-label={label} title={label} aria-busy={busy}>
          {busy ? <RefreshCw className="animate-spin" /> : <ArrowDownToLine />}
          {attention && <span className="absolute right-0 top-0 size-2.5 rounded-full bg-negative ring-2 ring-canvas" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-[300px]">
        <DropdownMenuItem className={ITEM} disabled={busy} onSelect={() => void updateAll()}>
          <RefreshCw className={cn("text-brand", busy && "animate-spin")} />
          <span>
            <span className="block font-medium">{t(busy ? "menu.updating" : "menu.update")}</span>
            <span className="block text-xs text-subtle">{t("menu.updateHint")}</span>
            {attention ? (
              <span className="mt-0.5 block text-xs text-negative">{t("menu.attention")}</span>
            ) : (
              last && <span className="mt-0.5 block text-xs text-subtle">{t("menu.last", { when: lastSyncText(last) })}</span>
            )}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem className={ITEM} onSelect={() => openImport(true)}>
          <Plus className="text-brand" />
          <span>
            <span className="block font-medium">{t("menu.add")}</span>
            <span className="block text-xs text-subtle">{t("menu.addHint")}</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
