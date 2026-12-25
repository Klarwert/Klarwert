/**
 * Alle nummerierten Migrationen dieses Ordners. Version und Name stehen im Dateinamen
 * (`037_indizes.sql`), eine neue Datei genügt also. Der Inhalt wird erst geladen, wenn eine
 * Migration wirklich aussteht: beim normalen Start bleibt das SQL auf der Platte.
 */
export interface Migration {
  version: number;
  name: string;
  load: () => Promise<string>;
}

const files = import.meta.glob<string>("./*.sql", { query: "?raw", import: "default" });

export const MIGRATIONS: Migration[] = Object.entries(files)
  .map(([path, load]) => {
    const match = /(\d{3})_(\w+)\.sql$/.exec(path);
    if (!match) throw new Error(`Migration ohne gültigen Dateinamen: ${path}`);
    return { version: Number(match[1]), name: match[2], load };
  })
  .sort((a, b) => a.version - b.version);
