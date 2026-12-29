import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Cable, ChevronRight, Landmark, type LucideIcon } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { firstWay, recommendWay, WAY_PREFERENCES, waysFor, type Way, type WayId, type WayPreference } from "@/lib/providers/ways";
import type { Provider } from "@/lib/providers/guides";
import { listFintsBanks } from "@/lib/sync/providers/fints";
import { getVaultOverview } from "@/lib/sync/vault";
import { showErrorToast } from "@/lib/errorToast";
import { cn } from "@/lib/utils";

const PREFERENCE_KEY = ["setting", "preferred_way"] as const;
const ICONS: Record<Exclude<WayId, "file">, LucideIcon> = { enable_banking: Cable, fints: Landmark, comdirect: Landmark, scalable: Cable };

export const useFintsBanks = () => useQuery({ queryKey: ["fints-banks"], queryFn: listFintsBanks, staleTime: Infinity });

/** Alle Wege zu diesem Anbieter, der bevorzugte zuerst. `undefined`, bis feststeht, welcher das ist. */
export function useWays(provider: Provider): { ways: Way[]; first: Way | null; recommended: Way | null } | undefined {
  const { data: banks } = useFintsBanks();
  const { data: preference } = useQuery({ queryKey: PREFERENCE_KEY, queryFn: () => getSetting("preferred_way") });
  const { data: vault } = useQuery({ queryKey: ["vault-overview"], queryFn: () => getVaultOverview().catch(() => null) });
  if (!banks || !preference || vault === undefined) return undefined;
  const ways = waysFor(provider, banks);
  const recommended = recommendWay(ways, { enableBankingReady: Boolean(vault?.enableBanking) });
  const first = firstWay(ways, recommended, preference);
  return { ways: first ? [first, ...ways.filter((w) => w !== first)] : ways, first, recommended };
}

interface WayCardsProps {
  ways: Way[];
  recommended: Way | null;
  /** Broker und Depots: FinTS nennt nur den Bestand */
  depot: boolean;
  onChoose: (way: Way) => void;
}

/** Die Wege, auf denen Thesarium selbst abruft. Ein Klick auf die Karte beginnt die Einrichtung. */
export function WayCards({ ways, recommended, depot, onChoose }: WayCardsProps) {
  const { t } = useTranslation("sync");
  return (
    <ul className="space-y-2">
      {ways.map((way, i) => {
        if (way.id === "file") return null;
        const Icon = ICONS[way.id];
        const note = way.id === "fints" && depot ? t("ways.fints.depot") : way.uncertain ? t("ways.uncertain") : null;
        return (
          <li key={way.id}>
            <button
              type="button"
              onClick={() => onChoose(way)}
              className={cn(
                "flex w-full gap-3 rounded-card border p-3.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                i === 0 ? "border-brand bg-brand/5" : "border-border",
              )}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-brand/10 text-brand">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium text-ink">{t(`ways.${way.id}.title`)}</span>
                  {way === recommended && <Badge strong>{t("ways.recommended")}</Badge>}
                  {way.unproven && <Badge>{t("ways.new")}</Badge>}
                </span>
                <span className="block text-sm text-subtle">{t(`ways.${way.id}.text`)}</span>
                {note && <span className="block text-sm text-subtle">{note}</span>}
                <span className="block text-xs text-subtle">{t(`ways.${way.id}.effort`)}</span>
              </span>
              <ChevronRight className="mt-2 size-4 shrink-0 text-subtle/60" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Badge({ strong = false, children }: { strong?: boolean; children: string }) {
  return <span className={cn("rounded-pill px-2 py-0.5 text-[11px] font-medium", strong ? "bg-brand text-on-brand" : "bg-fill text-subtle")}>{children}</span>;
}

/** Was dem Nutzer wichtig ist, für alle Banken. Der passende Weg steht danach überall oben. */
export function PreferredWaySelect({ id }: { id: string }) {
  const { t } = useTranslation("sync");
  const { data: preference, refetch } = useQuery({ queryKey: PREFERENCE_KEY, queryFn: () => getSetting("preferred_way") });
  const choose = (value: string) =>
    void setSetting("preferred_way", value as WayPreference)
      .then(() => refetch())
      .catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e)));
  if (!preference) return null;
  return (
    <Select value={preference} onValueChange={choose}>
      <SelectTrigger id={id} className="w-auto min-w-[200px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {WAY_PREFERENCES.map((value) => (
          <SelectItem key={value} value={value}>
            {t(`ways.preference.${value}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
