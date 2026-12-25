import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/Card";
import { LineChart } from "@/components/charts/LineChart";
import { Segmented } from "@/components/ui/segmented";
import type { Person } from "@/db/types";
import { formatAxisAmount, formatEur, formatEurCompact } from "@/lib/money";
import { calculateFire } from "@/lib/rechner/fire";
import { euroText, numberText, toCents, toNumber, type Calculator } from "../useInputs";
import { CalculatorLayout, EuroField, FieldRow, MoreFields, NumberField, ResultStrip, ResultTile, SelectField, SwitchField } from "./fields";

export const fireDefaults = (taxRate: string) => ({
  fireMode: "when_free", fireMonthlyNet: euroText(2_500), fireReturn: "6", fireInflation: "2", fireSwr: numberText(3.5), fireTax: taxRate, fireTeilfreistellung: true, fireCapital: euroText(50_000),
  fireSavingsRate: euroText(800), fireTargetAge: "60", fireCapitalDepletion: false, firePersonId: "all",
});

/** Alter der gewählten Person, sonst ein mittlerer Wert. */
export function ageOf(persons: Person[] | undefined, id: string): number {
  const born = persons?.find((p) => String(p.id) === id)?.birth_year;
  return born ? new Date().getFullYear() - born : 35;
}

export function FireTab({ values: v, set, persons }: Calculator<ReturnType<typeof fireDefaults>> & { persons: Person[] | undefined }) {
  const { t } = useTranslation("rechner");
  const mode = v.fireMode === "how_much" ? "how_much" : "when_free";
  const currentAge = ageOf(persons, v.firePersonId);
  const result = useMemo(() => calculateFire({
    mode,
    monthlyNetIncomeCents: toCents(v.fireMonthlyNet),
    expectedReturnPercent: toNumber(v.fireReturn, -20, 50),
    inflationPercent: toNumber(v.fireInflation, -10, 50),
    swrPercent: toNumber(v.fireSwr, 0, 100),
    taxRatePercent: toNumber(v.fireTax, 0, 60),
    teilfreistellung: v.fireTeilfreistellung,
    currentCapitalCents: toCents(v.fireCapital),
    monthlySavingsRateCents: toCents(v.fireSavingsRate),
    targetAge: Math.round(toNumber(v.fireTargetAge, 1, 120)),
    capitalDepletion: v.fireCapitalDepletion,
    currentAge,
  }), [v, mode, currentAge]);
  const points = result.yearlyPoints;

  return (
    <CalculatorLayout title={t("common.inputs")} inputs={
      <>
        <Segmented label={t("fire.mode")} value={mode} onChange={(fireMode) => set({ fireMode })} options={[{ value: "when_free", label: t("fire.modes.when_free") }, { value: "how_much", label: t("fire.modes.how_much") }]} />
        <EuroField label={t("fire.monthlyNet")} info={t("fire.monthlyNetTooltip")} value={v.fireMonthlyNet} onChange={(fireMonthlyNet) => set({ fireMonthlyNet })} />
        <EuroField label={t("fire.capital")} value={v.fireCapital} onChange={(fireCapital) => set({ fireCapital })} />
        {mode === "when_free" ? (
          <EuroField label={t("fire.savingsRate")} value={v.fireSavingsRate} onChange={(fireSavingsRate) => set({ fireSavingsRate })} />
        ) : (
          <NumberField label={t("fire.targetAge")} unit={t("common.years")} value={v.fireTargetAge} onChange={(fireTargetAge) => set({ fireTargetAge })} />
        )}
        {persons && persons.length > 0 && (
          <SelectField
            label={t("fire.person")}
            value={v.firePersonId}
            onChange={(firePersonId) => set({ firePersonId })}
            options={[{ value: "all", label: t("fire.personAll") }, ...persons.map((p) => ({ value: String(p.id), label: p.birth_year ? `${p.name} (${t("fire.result.personYears", { years: ageOf(persons, String(p.id)) })})` : p.name }))]}
          />
        )}
        <MoreFields label={t("common.more")}>
          <FieldRow>
            <NumberField label={t("fire.return")} info={t("fire.returnTooltip")} value={v.fireReturn} onChange={(fireReturn) => set({ fireReturn })} />
            <NumberField label={t("fire.inflation")} value={v.fireInflation} onChange={(fireInflation) => set({ fireInflation })} />
            <NumberField label={t("fire.swr")} info={t("fire.swrTooltip")} value={v.fireSwr} onChange={(fireSwr) => set({ fireSwr })} />
            <NumberField label={t("fire.tax")} info={t("fire.taxTooltip")} value={v.fireTax} onChange={(fireTax) => set({ fireTax })} />
          </FieldRow>
          <SwitchField label={t("fire.teilfreistellung")} info={t("fire.teilfreistellungTooltip")} checked={v.fireTeilfreistellung} onChange={(fireTeilfreistellung) => set({ fireTeilfreistellung })} />
          <SwitchField label={t("fire.capitalDepletion")} info={t("fire.capitalDepletionTooltip")} checked={v.fireCapitalDepletion} onChange={(fireCapitalDepletion) => set({ fireCapitalDepletion })} />
        </MoreFields>
      </>
    }>
      <ResultStrip>
        <ResultTile label={t("fire.result.targetYearAge")} value={String(result.fireYear)} note={t("fire.result.inYears", { count: result.yearsToFire, age: result.fireAge })} />
        <ResultTile label={t("fire.result.requiredCapital")} value={formatEurCompact(result.requiredCapitalCents)} />
        <ResultTile label={t("fire.result.requiredSavingsRate")} value={formatEurCompact(result.monthlySavingsRateCents)} note={t("common.perMonth")} />
      </ResultStrip>
      <Card title={t("common.capitalCurve")}>
        <LineChart
          labels={points.map((p) => String(p.year))}
          series={[
            { name: t("common.capital"), color: 1, values: points.map((p) => p.totalCents) },
            { name: t("common.contributions"), color: "subtle", values: points.map((p) => p.contributionsCents) },
          ]}
          extraRows={(i) => [{ name: t("common.growth"), value: formatEur(points[i].growthCents), strong: true }]}
          label={t("common.capitalCurve")}
          height={300}
          zeroBased
          format={formatEur}
          formatAxis={formatAxisAmount}
        />
      </Card>
    </CalculatorLayout>
  );
}
