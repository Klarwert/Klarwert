import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Segmented } from "@/components/ui/segmented";
import { formatDecimal, formatEurCompact } from "@/lib/money";
import { compareHome, tippingPoint, type HomeInput } from "@/lib/rechner/immobilie";
import { HOME_COSTS, type HomeKind } from "@/lib/rechner/immobilieWerte";
import { euroText, numberText, toCents, toShare, toYears, type Calculator } from "../useInputs";
import { CalculatorLayout, EuroField, FieldRow, MoreFields, NumberField, ResultStrip, ResultTile } from "./fields";
import { GrowthFields, SharedFields, sharedAssumptions, sharedDefaults, StateField } from "./propertyInputs";
import { PropertyResult, SideBySide, YearTable } from "./PropertyResult";

const costTexts = (kind: HomeKind) => ({
  homeMaintenance: numberText(HOME_COSTS[kind].maintenance * 100),
  homeAdmin: euroText(HOME_COSTS[kind].adminMonthlyCents / 100),
});

export const homeDefaults = (taxRate: string) => ({
  ...sharedDefaults(taxRate),
  homeKind: "flat", homePrice: euroText(400_000), homeEquity: euroText(100_000), homeRent: euroText(1_300), homeRate: "4", homeYears: "20", homeRenovation: euroText(0), ...costTexts("flat"),
});

/** Kaufen oder mieten, wenn man selbst darin wohnt. */
export function HomeTab({ values: v, set }: Calculator<ReturnType<typeof homeDefaults>>) {
  const { t } = useTranslation("rechner");
  const input = useMemo<HomeInput>(() => ({
    ...sharedAssumptions(v),
    priceCents: toCents(v.homePrice),
    equityCents: toCents(v.homeEquity),
    renovationCents: toCents(v.homeRenovation),
    rentCents: toCents(v.homeRent),
    rate: toShare(v.homeRate, 0, 20),
    years: toYears(v.homeYears),
    maintenance: toShare(v.homeMaintenance, 0, 10),
    adminMonthlyCents: toCents(v.homeAdmin),
  }), [v]);
  const ready = input.priceCents > 0 && input.rentCents > 0;
  const result = useMemo(() => (ready ? compareHome(input) : null), [input, ready]);
  const tipping = useMemo(() => {
    if (!ready) return [];
    const even = (key: keyof HomeInput, low: number, high: number) => tippingPoint(compareHome, input, key, low, high);
    return [
      { label: t("home.rent"), current: input.rentCents, even: even("rentCents", input.rentCents / 10, input.rentCents * 10), unit: "euro" as const },
      { label: t("property.price"), current: input.priceCents, even: even("priceCents", input.priceCents / 5, input.priceCents * 5), unit: "euro" as const },
      { label: t("property.priceGrowth"), current: input.priceGrowth, even: even("priceGrowth", -0.05, 0.12), unit: "percent" as const },
      { label: t("property.return"), current: input.annualReturn, even: even("annualReturn", -0.02, 0.15), unit: "percent" as const },
    ];
  }, [input, ready, t]);
  const names = { property: t("home.buy"), investment: t("home.rentName") };
  const sideCosts = input.priceCents * input.sideCosts;

  return (
    <CalculatorLayout title={t("common.inputs")} inputs={
      <>
        <Segmented label={t("home.kind")} value={v.homeKind === "house" ? "house" : "flat"} onChange={(homeKind) => set({ homeKind, ...costTexts(homeKind) })} options={[{ value: "flat", label: t("home.flat") }, { value: "house", label: t("home.house") }]} />
        <EuroField label={t("property.price")} value={v.homePrice} onChange={(homePrice) => set({ homePrice })} />
        <StateField v={v} set={set} />
        <EuroField label={t("property.equity")} info={t("property.equityInfo")} value={v.homeEquity} onChange={(homeEquity) => set({ homeEquity })} />
        <EuroField label={t("home.rent")} info={t("home.rentInfo")} value={v.homeRent} onChange={(homeRent) => set({ homeRent })} />
        <FieldRow>
          <NumberField label={t("property.rate")} info={t("property.rateInfo")} value={v.homeRate} onChange={(homeRate) => set({ homeRate })} />
          <NumberField label={t("property.repayment")} info={t("property.repaymentInfo")} value={v.propRepayment} onChange={(propRepayment) => set({ propRepayment })} />
        </FieldRow>
        <NumberField label={t("home.years")} info={t("home.yearsInfo")} unit={t("common.years")} value={v.homeYears} onChange={(homeYears) => set({ homeYears })} />
        <GrowthFields v={v} set={set} />
        <MoreFields label={t("common.more")}>
          <FieldRow>
            <NumberField label={t("home.maintenance")} info={t("home.maintenanceInfo")} value={v.homeMaintenance} onChange={(homeMaintenance) => set({ homeMaintenance })} />
            <EuroField label={t("home.admin")} info={t("home.adminInfo")} value={v.homeAdmin} onChange={(homeAdmin) => set({ homeAdmin })} />
          </FieldRow>
          <EuroField label={t("home.renovation")} value={v.homeRenovation} onChange={(homeRenovation) => set({ homeRenovation })} />
          <SharedFields v={v} set={set} />
        </MoreFields>
      </>
    }>
      {!result ? <p className="card p-5 text-sm text-subtle">{t("property.incomplete")}</p> : (() => {
        const last = result.rows[result.rows.length - 1];
        const month = result.firstMonth;
        const buyerNet = last.property - (last.propertyValue - result.sellingCosts - last.balance);
        const notes = [
          input.equityCents < sideCosts && t("property.noteSideCosts", { amount: formatEurCompact(sideCosts) }),
          result.loan > 0 && input.years < input.fixedYears && t("property.notePenalty"),
        ].filter((note): note is string => Boolean(note));
        return (
          <PropertyResult
            names={names}
            start={result.start}
            rows={result.rows}
            breakEvenYear={result.breakEvenYear}
            inflation={toShare(v.propInflation, -5, 20)}
            tipping={tipping}
            scenario={(growth, offset) => compareHome({ ...input, priceGrowth: input.priceGrowth + growth, annualReturn: input.annualReturn + offset }).advantage}
            priceGrowth={input.priceGrowth}
            annualReturn={input.annualReturn}
            notes={notes}
            tiles={
              <ResultStrip>
                <ResultTile label={t("property.loan")} value={formatEurCompact(result.loan)} note={t("property.sideCostsNote", { amount: formatEurCompact(sideCosts) })} />
                <ResultTile label={t("home.monthlyBuy")} value={formatEurCompact(month.payment + month.maintenance + month.admin)} note={t("home.monthlyRent", { amount: formatEurCompact(month.rent) })} />
                <ResultTile label={t("property.priceToRent")} info={t("property.priceToRentInfo")} value={formatDecimal(result.priceToRent)} note={t("property.priceToRentNote")} />
              </ResultStrip>
            }
          >
            <SideBySide
              title={t("home.monthTitle")}
              description={t(month.difference >= 0 ? "home.monthDescription" : "home.monthDescriptionBuyer", { amount: formatEurCompact(Math.abs(month.difference)) })}
              columns={[
                { name: names.property, lines: [
                  { label: t("home.payment"), value: month.payment },
                  { label: t("home.maintenance"), value: month.maintenance },
                  ...(month.admin > 0 ? [{ label: t("home.admin"), value: month.admin }] : []),
                  ...(month.difference < 0 ? [{ label: t("home.invested"), value: -month.difference }] : []),
                  { label: t("home.sum"), value: Math.max(month.rent, month.payment + month.maintenance + month.admin), strong: true },
                ] },
                { name: names.investment, lines: [
                  { label: t("home.rentName2"), value: month.rent },
                  ...(month.difference > 0 ? [{ label: t("home.invested"), value: month.difference }] : []),
                  { label: t("home.sum"), value: Math.max(month.rent, month.payment + month.maintenance + month.admin), strong: true },
                ] },
              ]}
            />
            <SideBySide
              title={t("property.wealthTitle", { count: last.year })}
              columns={[
                { name: names.property, lines: [
                  { label: t("property.value"), value: last.propertyValue },
                  { label: t("property.balance"), value: -last.balance },
                  { label: t("property.selling"), value: -result.sellingCosts },
                  ...(buyerNet > 1 ? [{ label: t("property.depotNet"), value: buyerNet }] : []),
                  { label: t("property.net"), value: last.property, strong: true },
                ] },
                { name: names.investment, lines: [
                  { label: t("property.depot"), value: result.renterDepot },
                  { label: t("property.depotTax"), value: last.investment - result.renterDepot },
                  { label: t("property.net"), value: last.investment, strong: true },
                ] },
              ]}
            />
            <YearTable
              head={[t("property.year"), t("property.value"), t("property.balance"), t("property.netOf", { name: names.property }), t("property.netOf", { name: names.investment })]}
              rows={result.rows.map((r) => [String(r.year), r.propertyValue, r.balance, r.property, r.investment])}
            />
          </PropertyResult>
        );
      })()}
    </CalculatorLayout>
  );
}
