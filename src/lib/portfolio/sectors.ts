/** Die elf Branchen, nach denen die großen Indizes ihre Aktien ordnen. Die Reihenfolge ist auch die der Spalten in indexData.json. */
export const SECTORS = [
  "technology",
  "financials",
  "health",
  "industrials",
  "consumer_cyclical",
  "communication",
  "consumer_defensive",
  "energy",
  "materials",
  "utilities",
  "real_estate",
] as const;
export type Sector = (typeof SECTORS)[number];

export const isSector = (key: string): key is Sector => (SECTORS as readonly string[]).includes(key);

/** Namen, unter denen Yahoo die Branchen führt */
const NAMES: Record<string, Sector> = {
  technology: "technology",
  "financial services": "financials",
  healthcare: "health",
  industrials: "industrials",
  "consumer cyclical": "consumer_cyclical",
  "communication services": "communication",
  "consumer defensive": "consumer_defensive",
  energy: "energy",
  "basic materials": "materials",
  utilities: "utilities",
  "real estate": "real_estate",
};

export const sectorFrom = (name: string | null | undefined): Sector | null => NAMES[name?.trim().toLowerCase() ?? ""] ?? null;
