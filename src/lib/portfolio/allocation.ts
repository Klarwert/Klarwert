import type { AccountType, AssetClass, ValuableType } from "@/db/types";

export type WealthGroup = "cash" | "savings" | AssetClass;

interface AllocationAsset {
  id: number;
  kind: "account" | "valuable";
  account_type: AccountType | null;
  valuable_type: ValuableType | null;
}

export interface WealthAllocation {
  groups: { group: WealthGroup; cents: number }[];
  /** Kredite und überzogene Konten, als positiver Betrag */
  debtCents: number;
}

function groupOf(asset: AllocationAsset): WealthGroup {
  if (asset.kind === "valuable") {
    if (asset.valuable_type === "bargeld") return "cash";
    return asset.valuable_type === "bausparvertrag" ? "savings" : "other";
  }
  return asset.account_type === "tagesgeld" ? "savings" : "cash";
}

export type AccountGroup = "cash" | "savings" | "depots" | "valuables" | "debt";

const ACCOUNT_GROUPS: AccountGroup[] = ["cash", "savings", "depots", "valuables", "debt"];

/** Konten wie in einer Bilanz: gleiche Arten zusammen, was im Minus steht unter Schulden. Leere Gruppen fallen weg. */
export function groupAccounts<T extends AllocationAsset>(assets: T[], balances: Map<number, number>): { group: AccountGroup; assets: T[]; cents: number }[] {
  const groups = new Map<AccountGroup, T[]>(ACCOUNT_GROUPS.map((group) => [group, []]));
  const balance = (asset: T) => balances.get(asset.id) ?? 0;
  for (const asset of assets) {
    const kind = groupOf(asset);
    const group = balance(asset) < 0 || asset.account_type === "darlehen" ? "debt" : asset.account_type === "depot" ? "depots" : kind === "cash" || kind === "savings" ? kind : "valuables";
    groups.get(group)?.push(asset);
  }
  return [...groups]
    .filter(([, members]) => members.length > 0)
    .map(([group, members]) => ({
      group,
      assets: members.sort((a, b) => Math.abs(balance(b)) - Math.abs(balance(a))),
      cents: members.reduce((sum, asset) => sum + balance(asset), 0),
    }));
}

/** Worin steckt das Vermögen? Depots werden nach Anlageklassen aufgeteilt, Schulden getrennt gezählt. */
export function computeWealthAllocation(
  assets: AllocationAsset[],
  balances: Map<number, number>,
  depotClasses: { assetClass: AssetClass; cents: number }[],
): WealthAllocation {
  const sums = new Map<WealthGroup, number>();
  let debtCents = 0;
  const add = (group: WealthGroup, cents: number) => sums.set(group, (sums.get(group) ?? 0) + cents);
  for (const asset of assets) {
    if (asset.account_type === "depot") continue;
    const cents = balances.get(asset.id) ?? 0;
    if (cents < 0) debtCents -= cents;
    else add(groupOf(asset), cents);
  }
  for (const c of depotClasses) add(c.assetClass, c.cents);
  return {
    groups: [...sums].filter(([, cents]) => cents > 0).map(([group, cents]) => ({ group, cents })).sort((a, b) => b.cents - a.cents),
    debtCents,
  };
}
