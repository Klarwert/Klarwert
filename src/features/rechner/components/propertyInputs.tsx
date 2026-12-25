import { useTranslation } from "react-i18next";
import { formatPercent } from "@/lib/money";
import type { InvestmentAssumptions, LoanTerms } from "@/lib/rechner/immobilie";
import { FALLBACK_TRANSFER_TAX, STATES, TRANSFER_TAX, type GermanState } from "@/lib/rechner/immobilieWerte";
import { euroText, numberText, toCents, toShare, toYears } from "../useInputs";
import { EuroField, FieldRow, NumberField, SelectField } from "./fields";

/** Annahmen, die beide Immobilienrechner gleich haben. Ohne Vorsilbe, damit ein Wert für beide gilt. */
export const sharedDefaults = (taxRate: string) => ({
  propState: "", propAgent: numberText(3.57), propNotary: "2", propRepayment: "2", propFixedYears: "10", propFollowUpRate: numberText(4.5), propSpecial: euroText(0),
  propRentGrowth: "2", propCostGrowth: "2", propPriceGrowth: "2", propSelling: numberText(3.57), propReturn: "6", propTer: numberText(0.2), propCapitalTax: taxRate, propAllowance: euroText(1_000), propInflation: "2",
});
export type SharedInputs = ReturnType<typeof sharedDefaults>;

const isState = (value: string): value is GermanState => value in TRANSFER_TAX;
export const transferTax = (state: string): number => (isState(state) ? TRANSFER_TAX[state] : FALLBACK_TRANSFER_TAX);

export function sharedAssumptions(v: SharedInputs): InvestmentAssumptions & Omit<LoanTerms, "rate"> & { sideCosts: number; rentGrowth: number; costGrowth: number; priceGrowth: number; sellingCosts: number } {
  return {
    sideCosts: transferTax(v.propState) + toShare(v.propNotary, 0) + toShare(v.propAgent, 0),
    repayment: toShare(v.propRepayment, 0),
    fixedYears: toYears(v.propFixedYears, 40),
    followUpRate: toShare(v.propFollowUpRate, 0, 20),
    specialCents: toCents(v.propSpecial),
    rentGrowth: toShare(v.propRentGrowth, -10, 20),
    costGrowth: toShare(v.propCostGrowth, -10, 20),
    priceGrowth: toShare(v.propPriceGrowth, -10, 20),
    sellingCosts: toShare(v.propSelling, 0, 20),
    annualReturn: toShare(v.propReturn, -10, 30),
    ter: toShare(v.propTer, 0, 5),
    capitalTax: toShare(v.propCapitalTax, 0, 60),
    allowanceCents: toCents(v.propAllowance),
  };
}

interface Props {
  v: SharedInputs;
  set: (change: Partial<SharedInputs>) => void;
}

export function StateField({ v, set }: Props) {
  const { t } = useTranslation("rechner");
  return (
    <SelectField
      label={t("property.state")}
      info={t("property.stateInfo")}
      value={v.propState}
      placeholder={t("property.statePlaceholder")}
      onChange={(propState) => set({ propState })}
      hint={v.propState ? undefined : t("property.stateHint", { value: formatPercent(FALLBACK_TRANSFER_TAX) })}
      options={STATES.map((state) => ({ value: state, label: `${t(`property.states.${state}`)} (${formatPercent(TRANSFER_TAX[state])})` })).sort((a, b) => a.label.localeCompare(b.label))}
    />
  );
}

export function GrowthFields({ v, set }: Props) {
  const { t } = useTranslation("rechner");
  return (
    <FieldRow>
      <NumberField label={t("property.priceGrowth")} info={t("property.priceGrowthInfo")} value={v.propPriceGrowth} onChange={(propPriceGrowth) => set({ propPriceGrowth })} />
      <NumberField label={t("property.return")} info={t("property.returnInfo")} value={v.propReturn} onChange={(propReturn) => set({ propReturn })} />
    </FieldRow>
  );
}

/** Kauf, Kredit und Geldanlage: Felder unter „Weitere Annahmen“. */
export function SharedFields({ v, set, repayment = false }: Props & { repayment?: boolean }) {
  const { t } = useTranslation("rechner");
  return (
    <>
      <FieldRow>
        <NumberField label={t("property.agent")} info={t("property.agentInfo")} value={v.propAgent} onChange={(propAgent) => set({ propAgent })} />
        <NumberField label={t("property.notary")} value={v.propNotary} onChange={(propNotary) => set({ propNotary })} />
        {repayment && <NumberField label={t("property.repayment")} info={t("property.repaymentInfo")} value={v.propRepayment} onChange={(propRepayment) => set({ propRepayment })} />}
        <NumberField label={t("property.fixedYears")} unit={t("common.years")} value={v.propFixedYears} onChange={(propFixedYears) => set({ propFixedYears })} />
        <NumberField label={t("property.followUpRate")} info={t("property.followUpInfo")} value={v.propFollowUpRate} onChange={(propFollowUpRate) => set({ propFollowUpRate })} />
        <EuroField label={t("property.special")} value={v.propSpecial} onChange={(propSpecial) => set({ propSpecial })} />
        <NumberField label={t("property.rentGrowth")} value={v.propRentGrowth} onChange={(propRentGrowth) => set({ propRentGrowth })} />
        <NumberField label={t("property.costGrowth")} value={v.propCostGrowth} onChange={(propCostGrowth) => set({ propCostGrowth })} />
        <NumberField label={t("property.selling")} info={t("property.sellingInfo")} value={v.propSelling} onChange={(propSelling) => set({ propSelling })} />
        <NumberField label={t("property.ter")} value={v.propTer} onChange={(propTer) => set({ propTer })} />
        <NumberField label={t("property.capitalTax")} info={t("fire.taxTooltip")} value={v.propCapitalTax} onChange={(propCapitalTax) => set({ propCapitalTax })} />
        <EuroField label={t("property.allowance")} info={t("property.allowanceInfo")} value={v.propAllowance} onChange={(propAllowance) => set({ propAllowance })} />
        <NumberField label={t("property.inflation")} info={t("property.inflationInfo")} value={v.propInflation} onChange={(propInflation) => set({ propInflation })} />
      </FieldRow>
    </>
  );
}
