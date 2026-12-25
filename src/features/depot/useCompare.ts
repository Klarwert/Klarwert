import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { slotColor, type ChartColor } from "@/components/charts/colors";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { todayIso } from "@/lib/dates";
import { addDays } from "@/lib/portfolio/performance";
import type { SecurityValue } from "./components/SecurityFields";

export const COMPARE_PERIODS = ["1y", "3y", "5y", "10y", "max", "custom"] as const;
/** Mit dem eigenen Depot acht Linien, so viele Farben lassen sich sicher unterscheiden. */
export const MAX_COMPARED = 7;

export interface CompareSettings {
  /** Jedes Wertpapier behält seine Farbe, auch wenn andere wegfallen. */
  items: (SecurityValue & { slot: ChartColor })[];
  withDepot: boolean;
  period: (typeof COMPARE_PERIODS)[number];
  from: string;
  to: string;
  /** Beträge so, wie sie im Feld stehen */
  once: string;
  monthly: string;
}

const Schema = z.object({
  items: z.array(z.object({ isin: z.string(), name: z.string(), slot: z.number().int().min(2).max(8) })).max(MAX_COMPARED),
  withDepot: z.boolean(),
  period: z.enum(COMPARE_PERIODS),
  from: z.string(),
  to: z.string(),
  once: z.string(),
  monthly: z.string(),
});

const createDefault = (): CompareSettings => ({
  items: [],
  withDepot: true,
  period: "5y",
  from: addDays(todayIso(), -365),
  to: todayIso(),
  once: "10.000,00",
  monthly: "",
});

/** Auswahl des Vergleichs. Sie bleibt gespeichert und steht beim nächsten Mal wieder da. */
export function useCompare() {
  const [compare, setCompare] = useState<CompareSettings>(createDefault);

  useEffect(() => {
    void getSetting("depot_compare").then((json) => {
      if (!json) return;
      try {
        const parsed = Schema.safeParse(JSON.parse(json));
        if (parsed.success) setCompare(parsed.data as CompareSettings);
      } catch {
        // Unlesbare Auswahl: mit dem Standard weitermachen.
      }
    });
  }, []);

  const change = useCallback((next: Partial<CompareSettings>) => {
    setCompare((previous) => {
      const merged = { ...previous, ...next };
      void setSetting("depot_compare", JSON.stringify(merged));
      return merged;
    });
  }, []);

  const add = useCallback((security: SecurityValue) => {
    setCompare((previous) => {
      if (previous.items.length >= MAX_COMPARED || previous.items.some((i) => i.isin === security.isin)) return previous;
      // Platz 1 gehört dem eigenen Depot.
      const free = [1, 2, 3, 4, 5, 6, 7].map(slotColor).find((slot) => !previous.items.some((i) => i.slot === slot)) ?? "other";
      const merged = { ...previous, items: [...previous.items, { ...security, slot: free }] };
      void setSetting("depot_compare", JSON.stringify(merged));
      return merged;
    });
  }, []);

  return { compare, change, add };
}
