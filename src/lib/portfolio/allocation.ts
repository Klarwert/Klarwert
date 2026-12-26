import type { AccountType, AssetClass, ValuableType } from "@/db/types";

export type WealthGroup = "cash" | "savings" | AssetClass;

interface AllocationAsset {
  id: number;
  kind: "account" | "valuable";
  account_type: AccountType | null;
  valuable_type: ValuableType | null;
  is_settlement?: 0 | 1;
}

/** Kredite und überzogene Konten. Ein Verrechnungskonto steht nach einem Kauf oft kurz im Minus, das ist keine Schuld. */
export const isDebt = (asset: AllocationAsset, cents: number) => asset.account_type === "darlehen" || (cents < 0 && !asset.is_settlement);

export function groupOf(asset: AllocationAsset): WealthGroup {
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
    const group = isDebt(asset, balance(asset)) ? "debt" : asset.account_type === "depot" ? "depots" : kind === "cash" || kind === "savings" ? kind : "valuables";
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
