import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatDecimal, formatEurCompact, formatPercent } from "@/lib/money";
import { compareRental, tippingPoint, type RentalInput } from "@/lib/rechner/immobilie";
import { defaultDepreciation, type Depreciation } from "@/lib/rechner/immobilieWerte";
import { euroText, numberText, toCents, toNumber, toShare, toYears, type Calculator } from "../useInputs";
import { CalculatorLayout, EuroField, FieldRow, MoreFields, NumberField, ResultStrip, ResultTile, SelectField } from "./fields";
import { GrowthFields, SharedFields, sharedAssumptions, sharedDefaults, StateField } from "./propertyInputs";
import { PropertyResult, SideBySide, YearTable } from "./PropertyResult";

const DEPRECIATIONS: Depreciation[] = ["linear2", "linear2.5", "linear3", "degressive5"];

export const rentalDefaults = (taxRate: string) => ({
  ...sharedDefaults(taxRate),
  rentalPrice: euroText(250_000), rentalEquity: euroText(60_000), rentalRent: euroText(900), rentalBuilt: "1990", rentalRate: numberText(4.2), rentalTax: "42", rentalYears: "15",
  rentalVacancy: "2", rentalAdmin: euroText(440), rentalMaintenance: euroText(1_300), rentalBuilding: "75", rentalDepreciation: "auto",
});

/** Wohnung kaufen und vermieten oder das Geld in einen ETF stecken. */
export function RentalTab({ values: v, set }: Calculator<ReturnType<typeof rentalDefaults>>) {
  const { t } = useTranslation("rechner");
  const input = useMemo<RentalInput>(() => ({
    ...sharedAssumptions(v),
    priceCents: toCents(v.rentalPrice),
    equityCents: toCents(v.rentalEquity),
    rentCents: toCents(v.rentalRent),
    rate: toShare(v.rentalRate, 0, 20),
    years: toYears(v.rentalYears),
    incomeTax: toShare(v.rentalTax, 0, 60),
    vacancy: toShare(v.rentalVacancy, 0, 100),
    adminCents: toCents(v.rentalAdmin),
    maintenanceCents: toCents(v.rentalMaintenance),
    buildingShare: toShare(v.rentalBuilding, 0, 100),
    depreciation: DEPRECIATIONS.find((d) => d === v.rentalDepreciation) ?? defaultDepreciation(toNumber(v.rentalBuilt, 0, 3000)),
  }), [v]);
  const ready = input.priceCents > 0 && input.rentCents > 0;
  const result = useMemo(() => (ready ? compareRental(input) : null), [input, ready]);
  const tipping = useMemo(() => {
    if (!ready) return [];
    const even = (key: keyof RentalInput, low: number, high: number) => tippingPoint(compareRental, input, key, low, high);
    return [
      { label: t("rental.rent"), current: input.rentCents, even: even("rentCents", input.rentCents / 10, input.rentCents * 10), unit: "euro" as const },
      { label: t("property.price"), current: input.priceCents, even: even("priceCents", input.priceCents / 5, input.priceCents * 5), unit: "euro" as const },
      { label: t("property.priceGrowth"), current: input.priceGrowth, even: even("priceGrowth", -0.05, 0.12), unit: "percent" as const },
      { label: t("property.return"), current: input.annualReturn, even: even("annualReturn", -0.02, 0.2), unit: "percent" as const },
    ];
  }, [input, ready, t]);
  const names = { property: t("rental.property"), investment: "ETF" };
  const sideCosts = input.priceCents * input.sideCosts;

  return (
    <CalculatorLayout title={t("common.inputs")} inputs={
      <>
        <EuroField label={t("property.price")} value={v.rentalPrice} onChange={(rentalPrice) => set({ rentalPrice })} />
        <StateField v={v} set={set} />
        <EuroField label={t("property.equity")} info={t("property.equityInfo")} value={v.rentalEquity} onChange={(rentalEquity) => set({ rentalEquity })} />
        <EuroField label={t("rental.rent")} info={t("rental.rentInfo")} value={v.rentalRent} onChange={(rentalRent) => set({ rentalRent })} />
        <FieldRow>
          <NumberField label={t("property.rate")} info={t("property.rateInfo")} value={v.rentalRate} onChange={(rentalRate) => set({ rentalRate })} />
          <NumberField label={t("rental.tax")} info={t("rental.taxInfo")} value={v.rentalTax} onChange={(rentalTax) => set({ rentalTax })} />
          <NumberField label={t("rental.built")} info={t("rental.builtInfo")} unit="" value={v.rentalBuilt} onChange={(rentalBuilt) => set({ rentalBuilt })} />
          <NumberField label={t("rental.years")} info={t("rental.yearsInfo")} unit={t("common.years")} value={v.rentalYears} onChange={(rentalYears) => set({ rentalYears })} />
        </FieldRow>
        <GrowthFields v={v} set={set} />
        <MoreFields label={t("common.more")}>
          <FieldRow>
            <NumberField label={t("rental.vacancy")} info={t("rental.vacancyInfo")} value={v.rentalVacancy} onChange={(rentalVacancy) => set({ rentalVacancy })} />
            <NumberField label={t("rental.building")} info={t("rental.buildingInfo")} value={v.rentalBuilding} onChange={(rentalBuilding) => set({ rentalBuilding })} />
            <EuroField label={t("rental.admin")} info={t("rental.adminInfo")} value={v.rentalAdmin} onChange={(rentalAdmin) => set({ rentalAdmin })} />
            <EuroField label={t("rental.maintenance")} info={t("rental.maintenanceInfo")} value={v.rentalMaintenance} onChange={(rentalMaintenance) => set({ rentalMaintenance })} />
          </FieldRow>
          <SelectField
            label={t("rental.depreciation")}
            info={t("rental.depreciationInfo")}
            value={v.rentalDepreciation}
            onChange={(rentalDepreciation) => set({ rentalDepreciation })}
            options={[{ value: "auto", label: t("rental.depreciationAuto") }, ...DEPRECIATIONS.map((d) => ({ value: d, label: t(`rental.depreciations.${d.replace(".", "_") as "linear2" | "linear2_5" | "linear3" | "degressive5"}`) }))]}
          />
          <SharedFields v={v} set={set} repayment />
        </MoreFields>
      </>
    }>
      {!result ? <p className="card p-5 text-sm text-subtle">{t("property.incomplete")}</p> : (() => {
        const last = result.rows[result.rows.length - 1];
        const first = result.rows[0];
        const paid = first.rent - first.costs - first.tax - first.cashflow;
        const sellingCosts = last.propertyValue * input.sellingCosts;
        const surplus = last.property - (last.propertyValue - sellingCosts - last.balance - last.speculationTax);
        const notes = [
          input.equityCents < sideCosts && t("property.noteSideCosts", { amount: formatEurCompact(sideCosts) }),
          last.speculationTax > 0 && t("rental.noteSpeculation", { amount: formatEurCompact(last.speculationTax) }),
          result.loan > 0 && input.years < input.fixedYears && t("property.notePenalty"),
        ].filter((note): note is string => Boolean(note));
        return (
          <PropertyResult
            names={names}
            subjects={{ property: t("rental.theProperty"), investment: t("rental.theEtf") }}
            start={result.start}
            rows={result.rows}
            breakEvenYear={result.breakEvenYear}
            inflation={toShare(v.propInflation, -5, 20)}
            tipping={tipping}
            scenario={(growth, offset) => compareRental({ ...input, priceGrowth: input.priceGrowth + growth, annualReturn: input.annualReturn + offset }).advantage}
            priceGrowth={input.priceGrowth}
            annualReturn={input.annualReturn}
            notes={notes}
            tiles={
              <>
              <ResultStrip>
                <ResultTile label={t(first.cashflow >= 0 ? "rental.cashflowPlus" : "rental.cashflowMinus")} info={t("rental.cashflowInfo")} value={formatEurCompact(Math.abs(first.cashflow) / 12)} note={t("rental.cashflowNote")} tone={first.cashflow >= 0 ? "positive" : "negative"} />
                <ResultTile label={t("rental.netYield")} info={t("rental.netYieldInfo")} value={formatPercent(result.netYield)} note={t("rental.grossYield", { value: formatPercent(result.grossYield), factor: formatDecimal(result.priceToRent) })} />
                <ResultTile label={t("rental.equityReturn")} info={t("rental.equityReturnInfo")} value={result.equityReturn === null ? "–" : formatPercent(result.equityReturn)} note={t("property.sideCostsNote", { amount: formatEurCompact(sideCosts) })} />
              </ResultStrip>
              <p className="px-1 text-xs text-subtle">{t("rental.leverage")}</p>
              </>
            }
          >
            <SideBySide
              title={t("rental.yearTitle")}
              columns={[
                { name: t("rental.cashColumn"), lines: [
                  { label: t("rental.rentYear"), value: first.rent },
                  { label: t("rental.costs"), value: -first.costs },
                  { label: t("rental.interest"), value: -first.interest },
                  { label: t("rental.repaid"), value: first.interest - paid },
                  { label: t(first.tax < 0 ? "rental.taxBack" : "rental.taxDue"), value: -first.tax },
                  { label: t(first.cashflow >= 0 ? "rental.left" : "rental.topUp"), value: first.cashflow, strong: true },
                ] },
                { name: t("rental.taxColumn"), lines: [
                  { label: t("rental.rentYear"), value: first.rent },
                  { label: t("rental.costs"), value: -first.costs },
                  { label: t("rental.interest"), value: -first.interest },
                  { label: t("rental.depreciation"), value: -first.depreciation },
                  { label: t("rental.taxable"), value: first.rent - first.costs - first.interest - first.depreciation, strong: true },
                ] },
              ]}
            />
            <SideBySide
              title={t("property.wealthTitle", { count: last.year })}
              columns={[
                { name: names.property, lines: [
                  { label: t("property.value"), value: last.propertyValue },
                  { label: t("property.balance"), value: -last.balance },
                  { label: t("property.selling"), value: -sellingCosts },
                  ...(last.speculationTax > 0 ? [{ label: t("rental.speculationTax"), value: -last.speculationTax }] : []),
                  ...(surplus > 1 ? [{ label: t("property.depotNet"), value: surplus }] : []),
                  { label: t("property.net"), value: last.property, strong: true },
                ] },
                { name: names.investment, lines: [
                  { label: t("rental.etfPaidIn"), value: result.paidIn },
                  { label: t("rental.etfGain"), value: last.investment - result.paidIn },
                  { label: t("property.net"), value: last.investment, strong: true },
                ] },
              ]}
            />
            <YearTable
              head={[t("property.year"), t("rental.rentYear"), t("rental.costs"), t("rental.interest"), t("rental.taxDue"), t("rental.left"), t("property.balance"), names.property, names.investment]}
              rows={result.rows.map((r) => [String(r.year), r.rent, r.costs, r.interest, r.tax, r.cashflow, r.balance, r.property, r.investment])}
            />
          </PropertyResult>
        );
      })()}
    </CalculatorLayout>
  );
}
