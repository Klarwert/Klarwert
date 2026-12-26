import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useCountryName } from "@/hooks/useCountryName";
import type { ExposureView } from "@/lib/portfolio/exposure";

/** Name einer Region, eines Landes oder einer Branche. */
export function useExposureLabel(): (view: ExposureView, key: string) => string {
  const { t } = useTranslation("depot");
  const countryName = useCountryName();
  return useCallback(
    (view, key) => {
      if (key === "unknown" || key === "not_equity" || key === "more") return t(`exposure.${key}`);
      if (view === "country") return countryName(key);
      return view === "region" ? t(`exposure.regions.${key}` as "exposure.regions.europe") : t(`exposure.sectors.${key}` as "exposure.sectors.energy");
    },
    [t, countryName],
  );
}
