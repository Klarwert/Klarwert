import { z } from "zod";
import type { CreateImportProfileInput } from "@/db/repositories/importProfiles";
import { computeHeaderFingerprint } from "@/lib/import/fingerprint";

/**
 * Bankformate aus einer Datei: die Liste aus dem Community-Repo (`profiles`), ein einzelnes Format von dort oder die ältere
 * Form mit `import_profiles`. Die Zuordnung der Spalten heißt je nach Herkunft `column_map` oder `column_map_json`.
 */

const ColumnMap = z.record(z.string(), z.string());

const TemplateSchema = z
  .object({
    name: z.string().min(1),
    column_map: ColumnMap.optional(),
    column_map_json: z
      .union([ColumnMap, z.string().transform((text, context) => {
        try {
          return ColumnMap.parse(JSON.parse(text));
        } catch {
          context.addIssue({ code: "custom", message: "column_map_json" });
          return z.NEVER;
        }
      })])
      .optional(),
    headers: z.array(z.string()).optional(),
    header_fingerprint: z.string().nullish(),
    delimiter: z.enum([",", ";", "\t"]).default(";"),
    encoding: z.string().nullish(),
    date_format: z.string().nullish(),
    decimal_format: z.enum(["de", "en"]).default("de"),
    import_all_columns: z.union([z.boolean(), z.literal(0), z.literal(1)]).default(true),
  })
  .transform((template, context): CreateImportProfileInput => {
    const columns = template.column_map ?? template.column_map_json;
    if (!columns || Object.keys(columns).length === 0) {
      context.addIssue({ code: "custom", message: "column_map" });
      return z.NEVER;
    }
    return {
      name: template.name,
      is_builtin: false,
      header_fingerprint: template.header_fingerprint ?? computeHeaderFingerprint(template.headers ?? Object.values(columns)),
      delimiter: template.delimiter,
      encoding: template.encoding ?? "utf-8",
      date_format: template.date_format ?? "dd.MM.yyyy",
      decimal_format: template.decimal_format,
      column_map_json: JSON.stringify(columns),
      import_all_columns: Boolean(template.import_all_columns),
      locally_modified: true,
    };
  });

const Templates = z.array(TemplateSchema);
const FileSchema = z.union([
  z.object({ profiles: Templates }).transform((file) => file.profiles),
  z.object({ import_profiles: Templates }).transform((file) => file.import_profiles),
  TemplateSchema.transform((template) => [template]),
]);

/** Leer, wenn in der Datei kein Bankformat steht. Ein kaputtes JSON wirft. */
export function readBankTemplates(text: string): CreateImportProfileInput[] {
  const parsed = FileSchema.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : [];
}
