export type CalculatorType = "fire" | "zinseszins" | "entnahme" | "wohnen" | "vermietung";

export interface SavedScenario {
  id: string;
  type: CalculatorType;
  name: string;
  inputsJson: string;
  createdAt: string;
}

const STORAGE_KEY = "klarwert_rechner_scenarios";

export function listSavedScenarios(): SavedScenario[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(list) ? (list as SavedScenario[]) : [];
  } catch {
    return [];
  }
}

export function saveScenario(type: CalculatorType, name: string, inputs: unknown): void {
  const scenario: SavedScenario = { id: crypto.randomUUID(), type, name: name.trim(), inputsJson: JSON.stringify(inputs), createdAt: new Date().toISOString() };
  localStorage.setItem(STORAGE_KEY, JSON.stringify([scenario, ...listSavedScenarios()]));
}

export function deleteScenario(id: string): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(listSavedScenarios().filter((s) => s.id !== id)));
}
