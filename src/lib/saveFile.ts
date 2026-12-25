import { isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile, writeTextFile } from "@tauri-apps/plugin-fs";

const TYPES = {
  csv: { name: "CSV", mime: "text/csv;charset=utf-8" },
  png: { name: "PNG", mime: "image/png" },
  svg: { name: "SVG", mime: "image/svg+xml" },
} as const;

/** Fragt nach dem Speicherort. Gibt false zurück, wenn der Nutzer abbricht. */
export async function saveFile(name: string, type: keyof typeof TYPES, content: string | Uint8Array<ArrayBuffer>): Promise<boolean> {
  const filename = `${name}.${type}`;
  if (isTauri()) {
    const path = await save({ defaultPath: filename, filters: [{ name: TYPES[type].name, extensions: [type] }] });
    if (!path) return false;
    await (typeof content === "string" ? writeTextFile(path, content) : writeFile(path, content));
    return true;
  }
  const url = URL.createObjectURL(new Blob([content], { type: TYPES[type].mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
  return true;
}
