import { ArrowDownToLine, Eye, EyeOff, Lock, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActiveFilters, FilterMenu } from "@/components/FilterMenu";
import { NotificationBellPopover } from "@/features/benachrichtigungen/NotificationBellPopover";
import { UpdateButton } from "@/features/sync/UpdateButton";
import { useNavigationStore, type PageKey } from "@/stores/navigationStore";
import { useImportStore } from "@/stores/importStore";
import { useSearchStore } from "@/stores/searchStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useProtectionStore } from "@/stores/protectionStore";
import { lockNow } from "@/features/schutz/useAutoLock";
import { shortcut } from "@/lib/utils";
import { useTranslation } from "react-i18next";

/** Nur hier wirken Konto und Person. Anderswo stünden die Filter nutzlos da. */
const FILTERED_PAGES: PageKey[] = ["uebersicht", "vermoegen", "depot", "transaktionen", "budgets", "kategorien"];

export function Globalbar() {
  const { t } = useTranslation(["app", "schutz"]);
  const canLock = useProtectionStore((s) => s.status?.place === "password");

  const hasFilters = useNavigationStore((s) => FILTERED_PAGES.includes(s.currentPage));

  const openSearch = useSearchStore((s) => s.setOpen);
  const openImport = useImportStore((s) => s.setDialogOpen);
  const privacyMode = useSettingsStore((s) => s.privacyMode);
  const setPrivacyMode = useSettingsStore((s) => s.setPrivacyMode);
  const privacyLabel = privacyMode ? t("globalbar.showAmounts") : t("globalbar.hideAmounts");

  return (
    <div className="flex min-h-[60px] items-center gap-2 px-4 pt-3 lg:px-8">
      {hasFilters && <ActiveFilters />}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {hasFilters && <FilterMenu />}
        <button
          type="button"
          onClick={() => openSearch(true)}
          className="mr-1 flex h-9 items-center gap-2 rounded-pill bg-fill px-3.5 text-sm text-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Search className="size-4" />
          <span className="sr-only xl:not-sr-only">{t("quickSearch.title")}</span>
          <kbd className="hidden font-sans text-xs xl:inline">{shortcut("K")}</kbd>
        </button>
        <UpdateButton />
        <Button variant="ghost" size="icon" aria-pressed={privacyMode} aria-label={privacyLabel} title={privacyLabel} onClick={() => void setPrivacyMode(!privacyMode)}>
          {privacyMode ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </Button>
        {canLock && (
          <Button variant="ghost" size="icon" aria-label={t("schutz:settings.lockAction")} title={`${t("schutz:settings.lockAction")} (${shortcut("L")})`} onClick={() => void lockNow()}>
            <Lock className="size-4" />
          </Button>
        )}
        <NotificationBellPopover />
        <Button size="icon" className="ml-1.5" aria-label={t("common.import")} title={t("common.import")} onClick={() => openImport(true)}>
          <ArrowDownToLine />
        </Button>
      </div>
    </div>
  );
}
