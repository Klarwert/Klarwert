import { useQuery } from "@tanstack/react-query";
import { RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/dates";
import { errorText } from "@/lib/errors";
import { checkSecurity, readReport } from "@/lib/security";
import { cn } from "@/lib/utils";
import { useProtectionStore } from "@/stores/protectionStore";

/** Prüft einmal bei jedem Öffnen der Seite. `gcTime: 0` vergisst das Ergebnis beim Verlassen, es steht also nie ein altes da. */
export function useSecurityReport() {
  return useQuery({ queryKey: ["security-report"], queryFn: checkSecurity, staleTime: Infinity, gcTime: 0, retry: false });
}

/** Sagt in ganzen Sätzen, wie es um den Schutz steht. Grün nur, wenn jede Prüfung wirklich gelaufen und gut ausgegangen ist. */
export function SecurityStatus() {
  const { t } = useTranslation("schutz");
  const place = useProtectionStore((s) => s.status?.place) ?? "keychain";
  const { data, error, isFetching, dataUpdatedAt, refetch } = useSecurityReport();
  const report = !isFetching && !error && data ? readReport(data, place) : null;
  const Icon = report && !report.good ? ShieldAlert : ShieldCheck;

  return (
    <section className="card flex items-start gap-4 p-5" aria-live="polite">
      <Icon className={cn("mt-0.5 size-6 shrink-0", !report ? "text-subtle" : report.good ? "text-positive" : "text-warning")} strokeWidth={1.8} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-relaxed text-ink">
          {isFetching ? t("status.checking") : report ? report.findings.map((finding) => t(`status.${finding}`)).join(" ") : t("status.failed", { error: errorText(error) })}
        </p>
        {report && <p className="mt-1 text-xs text-subtle">{t("status.checkedAt", { time: formatTime(new Date(dataUpdatedAt)) })}</p>}
      </div>
      <Button variant="ghost" size="icon" disabled={isFetching} aria-label={t("status.again")} title={t("status.again")} onClick={() => void refetch()}>
        <RefreshCw className={cn("size-4", isFetching && "animate-spin")} />
      </Button>
    </section>
  );
}
