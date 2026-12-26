import { readCalculator, writeCalculator } from "@/lib/calculatorMemory";

export type CalculatorType = "fire" | "zinseszins" | "entnahme" | "wohnen" | "vermietung";

export interface SavedScenario {
  id: string;
  type: CalculatorType;
  name: string;
  inputsJson: string;
  createdAt: string;
}

const save = (list: SavedScenario[]) => writeCalculator("calculator_scenarios", JSON.stringify(list));

export function listSavedScenarios(): SavedScenario[] {
  try {
    const list: unknown = JSON.parse(readCalculator("calculator_scenarios") || "[]");
    return Array.isArray(list) ? (list as SavedScenario[]) : [];
  } catch {
    return [];
  }
}

export function saveScenario(type: CalculatorType, name: string, inputs: unknown): void {
  const scenario: SavedScenario = { id: crypto.randomUUID(), type, name: name.trim(), inputsJson: JSON.stringify(inputs), createdAt: new Date().toISOString() };
  save([scenario, ...listSavedScenarios()]);
}

export function deleteScenario(id: string): void {
  save(listSavedScenarios().filter((s) => s.id !== id));
}
