import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, CalendarClock, Check, ChevronDown, ChevronRight, FileDown, KeyRound, Landmark, Tags, UserRound, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getDb } from "@/db/client";
import { getCategorizationProgress, getRecentChanges } from "@/db/repositories/dashboard";
import { listCancelDeadlines } from "@/db/repositories/contracts";
import { listImportFiles } from "@/db/repositories/importFiles";
import { listNotifications } from "@/db/repositories/notifications";
import type { NotificationType } from "@/db/types";
import { useOpenNotification } from "@/features/benachrichtigungen/useOpenNotification";
import { needsAttention, needsRenewal, renewTarget } from "@/features/sync/ConnectionList";
import { useBankConnections, useSyncActions, useSyncSchedule } from "@/features/sync/useSync";
import { formatDate, timestampToIsoDate, todayIso } from "@/lib/dates";
import { needsFullName } from "@/lib/ownAccountDetection";
import { isWaitingForTan } from "@/lib/sync/engine";
import { hideAmountsInText } from "@/lib/money";
import { cn } from "@/lib/utils";
import { addDays } from "@/lib/portfolio/performance";
import { useGlobalFilterStore } from "@/stores/globalFilterStore";
import { useImportStore } from "@/stores/importStore";
import { useRecoveryCodeNoted } from "@/features/schutz/useRecoveryCode";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";

const MAX_TASKS = 4;
/** So früh vor Ablauf der Kündigungsfrist erinnern */
const CANCEL_NOTICE_DAYS = 30;
/** Reine Neuigkeiten ohne etwas zu tun bleiben in der Glocke. */
const NO_TASK: NotificationType[] = ["sparzweck_reached", "contract_ended"];

/** Was seit dem letzten Import dazukam und was gerade auf eine Entscheidung wartet. */
export function NewsCard() {
  const { t } = useTranslation(["uebersicht", "schutz"]);
  const openSettings = useNavigationStore((s) => s.openSettings);
  const codeNoted = useRecoveryCodeNoted();
  const assetId = useGlobalFilterStore((s) => s.selectedAccountId);
  const personId = useGlobalFilterStore((s) => s.selectedPersonId);
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const navigate = useNavigationStore((s) => s.navigate);
  const openNotification = useOpenNotification();
  const today = todayIso();
  const openImport = useImportStore((s) => s.setDialogOpen);
  const requestRenewals = useSyncStore((s) => s.requestRenewals);

  const { data: changes } = useQuery({ queryKey: ["dashboard-recent-changes", assetId, personId], queryFn: () => getRecentChanges({ assetId, personId }) });
  const { data: progress } = useQuery({ queryKey: ["dashboard-categorization-progress"], queryFn: getCategorizationProgress });
  const { data: notifications } = useQuery({ queryKey: ["notifications"], queryFn: () => listNotifications(30) });
  const { data: waitingFiles } = useQuery({ queryKey: ["import-files", "waiting"], queryFn: () => listImportFiles(20, "waiting") });
  const { data: deadlines } = useQuery({ queryKey: ["contracts", "cancel-deadlines", today], queryFn: () => listCancelDeadlines(today, addDays(today, CANCEL_NOTICE_DAYS)) });
  const { data: nameMissing } = useQuery({ queryKey: ["persons", "full-name-missing"], queryFn: async () => needsFullName(await getDb()) });
  const { data: connections } = useBankConnections();
  const { data: schedule } = useSyncSchedule();
  const { sync } = useSyncActions();
  const [showAll, setShowAll] = useState(false);
  if (changes === undefined || !progress || !notifications) return null;

  const tasks: { key: string; icon: LucideIcon; text: string; urgent: boolean; open: () => void }[] = notifications
    .filter((n) => !NO_TASK.includes(n.type))
    .map((n) => ({ key: `n${n.id}`, icon: Bell, text: hideAmountsInText(n.message), urgent: n.priority === "critical", open: () => openNotification(n) }));
  for (const contract of deadlines ?? []) {
    tasks.push({
      key: `c${contract.id}`,
      icon: CalendarClock,
      text: t("news.cancelContract", { name: contract.name, date: formatDate(contract.cancel_by, dateFormat) }),
      urgent: contract.cancel_by <= addDays(today, 7),
      open: () => navigate("vertraege"),
    });
  }
  for (const connection of connections ?? []) {
    if (needsAttention(connection)) tasks.push({ key: `b${connection.id}`, icon: Landmark, text: t("news.bankLogin", { name: connection.name }), urgent: true, open: () => (needsRenewal(connection) ? requestRenewals([renewTarget(connection)]) : openImport(true)) });
    else if (schedule && isWaitingForTan(connection, schedule, new Date()))
      tasks.push({ key: `b${connection.id}`, icon: Landmark, text: t("news.bankTan", { name: connection.name }), urgent: false, open: () => void sync([connection]) });
  }
  if (waitingFiles && waitingFiles.length > 0) {
    tasks.push({ key: "files", icon: FileDown, text: t("news.files", { count: waitingFiles.length }), urgent: false, open: () => openImport(true) });
  }
  if (codeNoted === false) tasks.push({ key: "code", icon: KeyRound, text: t("schutz:news.code"), urgent: false, open: () => openSettings("sicherheit") });
  if (nameMissing) tasks.push({ key: "name", icon: UserRound, text: t("news.fullName"), urgent: false, open: () => openSettings("haushalt") });
  if (progress.uncategorized > 0) {
    tasks.push({
      key: "uncategorized",
      icon: Tags,
      text: t("news.uncategorized", { count: progress.uncategorized }),
      urgent: false,
      open: () => openTransactions({ label: t("uncategorized"), scope: { categoryIds: [null] } }),
    });
  }
  tasks.sort((a, b) => Number(b.urgent) - Number(a.urgent));
  // Eine einzelne übrige Aufgabe braucht nicht mehr Platz als der Knopf, der sie zeigt.
  const hidden = tasks.length > MAX_TASKS + 1 ? tasks.length - MAX_TASKS : 0;

  return (
    <section className="card flex flex-col p-6">
      <h2 className="text-sm text-subtle">{t("news.title")}</h2>
      {changes ? (
        <button
          type="button"
          className="row-link mt-1 text-left"
          onClick={() => openTransactions({ label: t("news.newTransactions"), scope: { addedSince: changes.since } })}
        >
          <span className="block text-[28px] font-bold leading-tight tracking-[-0.04em] text-ink">{t("news.added", { count: changes.count })}</span>
          <span className="mt-1 block text-xs text-subtle">{t("news.addedAt", { date: formatDate(timestampToIsoDate(changes.addedAt), dateFormat) })}</span>
        </button>
      ) : (
        <p className="mt-1 text-lg font-medium text-ink">{t("news.none")}</p>
      )}

      <div className="mt-auto pt-4 text-sm">
        {tasks.length === 0 && (
          <p className="flex items-center gap-2 text-subtle">
            <Check className="size-4 text-positive" aria-hidden="true" />
            {t("news.allDone")}
          </p>
        )}
        {(showAll || hidden === 0 ? tasks : tasks.slice(0, MAX_TASKS)).map((task) => (
          <button key={task.key} type="button" onClick={task.open} className="row-link flex items-center gap-3 text-left">
            <task.icon className={cn("size-4 shrink-0", task.urgent ? "text-negative" : "text-subtle")} strokeWidth={1.9} aria-hidden="true" />
            <span className="line-clamp-2 min-w-0 flex-1 text-ink" title={task.text}>{task.text}</span>
            <ChevronRight className="size-3.5 shrink-0 text-subtle" aria-hidden="true" />
          </button>
        ))}
        {hidden > 0 && (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll(!showAll)}
            className="mt-1 flex items-center gap-1 rounded-control text-xs text-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {showAll ? t("news.less") : t("news.more", { count: hidden })}
            <ChevronDown className={cn("size-3.5 transition-transform", showAll && "rotate-180")} aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
