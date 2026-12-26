import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff, FileDown, Lock, MessageCircle, ReceiptText, Search, Settings, Tags, Wallet, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { listTransactions } from "@/db/repositories/transactions";
import { lockNow } from "@/features/schutz/useAutoLock";
import { rankEntry, searchEntries, type SearchEntry } from "@/features/suche/searchEntries";
import { SETTINGS_ENTRIES } from "@/features/suche/settingsEntries";
import { useAssets } from "@/hooks/useAssets";
import { translateCategoryName, useCategories } from "@/hooks/useCategories";
import { useDebounced } from "@/hooks/useDebounced";
import { categorySynonyms } from "@/lib/categorySearch";
import { formatDate } from "@/lib/dates";
import { formatEur } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useFeedbackStore } from "@/stores/feedbackStore";
import { useImportStore } from "@/stores/importStore";
import { useNavigationStore, type SettingsTab } from "@/stores/navigationStore";
import { useProtectionStore } from "@/stores/protectionStore";
import { useSettingsStore } from "@/stores/settingsStore";

interface Entry extends SearchEntry {
  icon: LucideIcon;
  detail?: ReactNode;
  run: () => void;
}

const PAGES = ["uebersicht", "vermoegen", "depot", "transaktionen", "budgets", "vertraege", "sammlungen", "kategorien", "steuer", "rechner", "profil"] as const;
const MAX_PER_GROUP = 5;

/** Ein Feld für alles: Seiten, Aktionen, Einstellungen, Konten, Kategorien und Buchungen. */
export function QuickSearch({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["app", "profil", "schutz", "sync"]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const text = query.trim();
  const debounced = useDebounced(text, 150);

  const navigate = useNavigationStore((s) => s.navigate);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const openSettings = useNavigationStore((s) => s.openSettings);
  const canLock = useProtectionStore((s) => s.status?.place === "password");
  const openImport = useImportStore((s) => s.setDialogOpen);
  const openFeedback = useFeedbackStore((s) => s.open);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const privacyMode = useSettingsStore((s) => s.privacyMode);
  const setPrivacyMode = useSettingsStore((s) => s.setPrivacyMode);
  const { data: assets } = useAssets(false);
  const { data: categories } = useCategories();
  const { data: bookings } = useQuery({
    queryKey: ["transactions", "quick-search", debounced],
    queryFn: () => listTransactions({ search: debounced, limit: MAX_PER_GROUP }),
    enabled: debounced.length >= 2,
  });

  const groups = useMemo(() => {
    const actions: Entry[] = [
      { id: "import", icon: FileDown, label: t("import.auto.title"), keywords: t("quickSearch.keywords.import"), run: () => openImport(true) },
      { id: "privacy", icon: privacyMode ? Eye : EyeOff, label: t(privacyMode ? "globalbar.showAmounts" : "globalbar.hideAmounts"), keywords: t("quickSearch.keywords.privacy"), run: () => void setPrivacyMode(!privacyMode) },
      { id: "feedback", icon: MessageCircle, label: t("nav.feedback"), keywords: t("quickSearch.keywords.feedback"), run: () => openFeedback() },
      ...(canLock ? [{ id: "lock", icon: Lock, label: t("schutz:settings.lockAction"), run: () => void lockNow() }] : []),
    ];
    const pages: Entry[] = PAGES.map((page) => ({ id: page, icon: ArrowRight, label: t(`nav.${page}`), keywords: t(`quickSearch.keywords.${page}`), run: () => navigate(page) }));
    if (!text) return [{ title: t("quickSearch.actions"), entries: actions }, { title: t("quickSearch.pages"), entries: pages }];

    const accounts: Entry[] = (assets ?? [])
      .filter((a) => a.kind === "account" && a.account_type !== "depot")
      .map((a) => ({ id: `a${a.id}`, icon: Wallet, label: a.name, run: () => openTransactions({ label: a.name, scope: { accountId: a.id } }) }));
    const settings: Entry[] = (Object.keys(SETTINGS_ENTRIES) as SettingsTab[]).flatMap((tab) =>
      SETTINGS_ENTRIES[tab].map((key) => ({ id: key.replace(/\W/g, "-"), icon: Settings, label: t(key), detail: t(`profil:tabs.${tab}`), run: () => openSettings(tab) })),
    );
    const categoryEntries: Entry[] = (categories ?? []).map((c) => {
      const label = translateCategoryName(c);
      return { id: `c${c.id}`, icon: Tags, label, keywords: categorySynonyms(c).join(" "), run: () => openTransactions({ label, scope: { categoryIds: [c.id] } }) };
    });
    const found: Entry[] = (debounced === text ? (bookings ?? []) : []).map((b) => ({
      id: `b${b.id}`,
      icon: ReceiptText,
      label: b.counterparty,
      detail: `${formatDate(b.booking_date, dateFormat)} · ${formatEur(b.amount_cents)}`,
      run: () => openTransactions({ label: b.counterparty, scope: { counterparty: b.counterparty } }),
    }));
    if (text.length >= 2) found.push({ id: "all", icon: Search, label: t("quickSearch.all", { text }), run: () => openTransactions({ label: `„${text}“`, scope: { text } }) });

    const byName = [
      { title: t("quickSearch.actions"), entries: searchEntries(actions, text) },
      { title: t("quickSearch.pages"), entries: searchEntries(pages, text).slice(0, MAX_PER_GROUP) },
      { title: t("nav.profil"), entries: searchEntries(settings, text).slice(0, MAX_PER_GROUP) },
      { title: t("quickSearch.accounts"), entries: searchEntries(accounts, text).slice(0, MAX_PER_GROUP) },
      { title: t("quickSearch.categories"), entries: searchEntries(categoryEntries, text).slice(0, MAX_PER_GROUP) },
    ].filter((group) => group.entries.length > 0);
    // Die Gruppe mit dem besten Treffer steht oben, damit Enter meistens das Richtige öffnet.
    byName.sort((a, b) => rankEntry(a.entries[0], text) - rankEntry(b.entries[0], text));
    return found.length > 0 ? [...byName, { title: t("quickSearch.bookings"), entries: found }] : byName;
  }, [t, text, debounced, assets, categories, bookings, privacyMode, dateFormat, navigate, openTransactions, openImport, openFeedback, openSettings, canLock, setPrivacyMode]);

  const flat = groups.flatMap((group) => group.entries);
  const current = flat[Math.min(active, flat.length - 1)] as Entry | undefined;

  function choose(entry: Entry | undefined) {
    if (!entry) return;
    onClose();
    entry.run();
  }

  function move(step: number) {
    const next = (Math.min(active, flat.length - 1) + step + flat.length) % flat.length;
    setActive(next);
    document.getElementById(`qs-${flat[next]?.id}`)?.scrollIntoView({ block: "nearest" });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="top-[12vh] max-w-[560px] translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">{t("quickSearch.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("quickSearch.placeholder")}</DialogDescription>
        <div className="flex items-center gap-3 border-b border-border/70 pl-5 pr-12">
          <Search className="size-4 shrink-0 text-subtle" />
          <input
            role="combobox"
            aria-expanded
            aria-controls="qs-list"
            aria-activedescendant={current && `qs-${current.id}`}
            aria-label={t("quickSearch.title")}
            autoFocus
            value={query}
            placeholder={t("quickSearch.placeholder")}
            className="h-14 w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-subtle"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
              } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                choose(current);
              }
            }}
          />
        </div>
        <div id="qs-list" role="listbox" aria-label={t("quickSearch.title")} className="max-h-[min(56vh,460px)] overflow-y-auto p-2">
          {groups.map((group) => (
            <div key={group.title} role="group" aria-label={group.title} className="pb-1">
              <p aria-hidden className="px-3 pb-1 pt-2 text-xs text-subtle">
                {group.title}
              </p>
              {group.entries.map((entry) => (
                <div
                  key={entry.id}
                  id={`qs-${entry.id}`}
                  role="option"
                  aria-selected={entry === current}
                  className={cn("flex cursor-default items-center gap-3 rounded-control px-3 py-2 text-sm text-ink", entry === current && "bg-ink/[0.08]")}
                  onMouseMove={() => setActive(flat.indexOf(entry))}
                  onClick={() => choose(entry)}
                >
                  <entry.icon className="size-4 shrink-0 text-subtle" strokeWidth={1.9} />
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                  {entry.detail && <span className="num shrink-0 text-xs text-subtle">{entry.detail}</span>}
                </div>
              ))}
            </div>
          ))}
          {flat.length === 0 && <p className="px-3 py-6 text-center text-sm text-subtle">{t("quickSearch.empty")}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
