import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  Calculator, ChartPie, FileText, FolderOpen, Landmark, LayoutGrid, LineChart, MessageCircle, PanelLeft, ReceiptText, Settings, Tags, Target, type LucideIcon,
} from "lucide-react";
import { ThesariumLogo } from "@/components/ThesariumMark";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn, shortcut } from "@/lib/utils";
import { useFeedbackStore } from "@/stores/feedbackStore";
import { useNavigationStore, type PageKey } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";

type NavPage = Exclude<PageKey, "profil">;

/** Oben, was man ständig braucht. Darunter Planung und Werkzeuge. */
const GROUPS: { title: "planen" | "werkzeuge" | null; pages: NavPage[] }[] = [
  { title: null, pages: ["uebersicht", "vermoegen", "depot", "transaktionen"] },
  { title: "planen", pages: ["budgets", "vertraege", "sammlungen"] },
  { title: "werkzeuge", pages: ["kategorien", "steuer", "rechner"] },
];

const PAGE_ICONS: Record<NavPage, LucideIcon> = {
  uebersicht: LayoutGrid,
  vermoegen: ChartPie,
  depot: LineChart,
  transaktionen: ReceiptText,
  budgets: Target,
  vertraege: FileText,
  sammlungen: FolderOpen,
  kategorien: Tags,
  steuer: Landmark,
  rechner: Calculator,
};

/** Eingeklappt steht der Name neben dem Symbol, sobald man darauf zeigt. */
function NavItem({ icon: Icon, label, active = false, collapsed, onClick }: { icon: LucideIcon; label: string; active?: boolean; collapsed: boolean; onClick: () => void }) {
  return (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex w-full items-center justify-center gap-2.5 rounded-control px-2.5 py-[7px] text-[14px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            !collapsed && "lg:justify-start",
            active ? "bg-ink/[0.08] font-semibold text-ink" : "text-subtle hover:bg-ink/[0.04] hover:text-ink",
          )}
        >
          <Icon className={cn("size-[17px] shrink-0", active ? "text-ink" : "text-subtle")} strokeWidth={1.9} />
          <span className={cn("sr-only", !collapsed && "lg:not-sr-only")}>{label}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className={cn("py-1.5 font-medium", !collapsed && "lg:hidden")}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function Sidebar() {
  const { t } = useTranslation("app");
  const currentPage = useNavigationStore((s) => s.currentPage);
  const navigate = useNavigationStore((s) => s.navigate);
  const openFeedback = useFeedbackStore((s) => s.open);
  const collapsed = useSettingsStore((s) => s.sidebarCollapsed);
  const setCollapsed = useSettingsStore((s) => s.setSidebarCollapsed);
  const toggleLabel = `${t(collapsed ? "nav.expand" : "nav.collapse")} (${shortcut("B")})`;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "b") return;
      event.preventDefault();
      void setCollapsed(!collapsed);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [collapsed, setCollapsed]);

  return (
    <nav aria-label={t("nav.label")} className={cn("flex h-full w-[60px] shrink-0 flex-col px-2 transition-[width] duration-200", !collapsed && "lg:w-[216px] lg:px-3")}>
      <div className={cn("flex flex-col items-center gap-3 pb-5 pt-5", !collapsed && "lg:flex-row lg:justify-between lg:pl-2.5")}>
        <button
          type="button"
          title={t("nav.home")}
          onClick={() => navigate("uebersicht")}
          className="rounded-control transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ThesariumLogo labelClassName={cn("sr-only", !collapsed && "lg:not-sr-only")} />
        </button>
        {/* Unter 1024 px ist ohnehin kein Platz für die Namen. */}
        <button
          type="button"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!collapsed}
          onClick={() => void setCollapsed(!collapsed)}
          className="hidden size-8 items-center justify-center rounded-control text-subtle transition-colors hover:bg-ink/[0.04] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:flex"
        >
          <PanelLeft className="size-[17px]" strokeWidth={1.9} />
        </button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto pb-3">
        {GROUPS.map((group) => (
          <div key={group.title ?? "main"}>
            {group.title && <p className={cn("hidden px-2.5 pb-1.5 text-xs font-medium text-subtle", !collapsed && "lg:block")}>{t(`nav.${group.title}`)}</p>}
            <ul className="space-y-0.5">
              {group.pages.map((page) => (
                <li key={page}>
                  <NavItem icon={PAGE_ICONS[page]} label={t(`nav.${page}`)} active={currentPage === page} collapsed={collapsed} onClick={() => navigate(page)} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mb-3 space-y-0.5">
        <NavItem icon={MessageCircle} label={t("nav.feedback")} collapsed={collapsed} onClick={() => openFeedback()} />
        <NavItem icon={Settings} label={t("nav.profil")} active={currentPage === "profil"} collapsed={collapsed} onClick={() => navigate("profil")} />
      </div>
    </nav>
  );
}
