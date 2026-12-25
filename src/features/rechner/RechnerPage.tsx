import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { X } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { deleteScenario, listSavedScenarios, saveScenario, type CalculatorType, type SavedScenario } from "@/db/repositories/rechner";
import { usePersons } from "@/hooks/usePersons";
import { formatDate, toIsoDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { getEffectiveCapitalTaxRate } from "@/lib/rechner/tax";
import { useSettingsStore } from "@/stores/settingsStore";
import { EntnahmeTab, entnahmeDefaults } from "./components/EntnahmeTab";
import { ageOf, FireTab, fireDefaults } from "./components/FireTab";
import { HomeTab, homeDefaults } from "./components/HomeTab";
import { RentalTab, rentalDefaults } from "./components/RentalTab";
import { ZinseszinsTab, zinsDefaults } from "./components/ZinseszinsTab";
import { bindInputs, numberText, pickInputs, useInputStore, type Inputs } from "./useInputs";

const TYPES: CalculatorType[] = ["fire", "zinseszins", "entnahme", "wohnen", "vermietung"];

export function RechnerPage() {
  const { t } = useTranslation("rechner");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const churchTax = useSettingsStore((s) => s.kirchensteuerAktiv);
  const churchRate = useSettingsStore((s) => s.kirchensteuerSatz);
  const { data: persons } = usePersons();
  const store = useInputStore();
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(listSavedScenarios);

  const active = TYPES.find((type) => type === store.stored.activeTab) ?? "fire";
  const taxRate = numberText(getEffectiveCapitalTaxRate(churchTax, churchRate));
  const defaults: Record<CalculatorType, Inputs> = {
    fire: fireDefaults(taxRate), zinseszins: zinsDefaults(taxRate), entnahme: entnahmeDefaults(taxRate), wohnen: homeDefaults(taxRate), vermietung: rentalDefaults(taxRate),
  };
  const scenarios = saved.filter((s) => s.type === active);

  function save() {
    if (!name.trim()) return;
    saveScenario(active, name, pickInputs(defaults[active], store.stored));
    setName("");
    setSaved(listSavedScenarios());
    toast.success(t("common.saveScenario"));
  }

  function load(scenario: SavedScenario) {
    try {
      store.set(pickInputs(defaults[scenario.type], JSON.parse(scenario.inputsJson) as Inputs));
      toast.success(t("common.loadScenario", { name: scenario.name }));
    } catch {
      showErrorToast(t("common.errorLoadScenario"));
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t("title")} details={[t(`descriptions.${active}`)]} />
      <Segmented label={t("title")} value={active} onChange={(activeTab) => store.set({ activeTab })} options={TYPES.map((type) => ({ value: type, label: t(`tabs.${type}`) }))} />

      {active === "fire" && <FireTab {...bindInputs(fireDefaults(taxRate), store)} persons={persons} />}
      {active === "zinseszins" && <ZinseszinsTab {...bindInputs(zinsDefaults(taxRate), store)} />}
      {active === "entnahme" && <EntnahmeTab {...bindInputs(entnahmeDefaults(taxRate), store)} age={ageOf(persons, String(store.stored.firePersonId ?? "all"))} />}
      {active === "wohnen" && <HomeTab {...bindInputs(homeDefaults(taxRate), store)} />}
      {active === "vermietung" && <RentalTab {...bindInputs(rentalDefaults(taxRate), store)} />}

      <section className="card flex flex-wrap items-center gap-2 p-4">
        <form className="flex min-w-0 flex-1 basis-72 gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Input aria-label={t("scenarios.placeholder")} placeholder={t("scenarios.placeholder")} value={name} onChange={(e) => setName(e.target.value)} className="max-w-xs" />
          <Button type="submit" variant="outline" disabled={!name.trim()}>{t("scenarios.saveButton")}</Button>
        </form>
        {scenarios.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label={t("scenarios.savedTitle")}>
            {scenarios.map((scenario) => (
              <li key={scenario.id} className="flex items-center rounded-full bg-fill pl-3 pr-1 text-sm">
                <button type="button" className="py-1.5 text-ink" title={formatDate(toIsoDate(new Date(scenario.createdAt)), dateFormat)} onClick={() => load(scenario)}>{scenario.name}</button>
                <button type="button" aria-label={t("scenarios.deleteAction", { name: scenario.name })} className="ml-1 rounded-full p-1.5 text-subtle hover:text-ink" onClick={() => { deleteScenario(scenario.id); setSaved(listSavedScenarios()); }}>
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="px-1 text-xs text-subtle">{t(active === "wohnen" || active === "vermietung" ? "property.disclaimer" : "common.disclaimer")}</p>
    </div>
  );
}
