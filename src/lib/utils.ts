import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Dateigröße in der Schreibweise des Systems (1 MB = 1000 kB), z. B. „1,3 MB“ */
export function formatFileSize(bytes: number, language: string): string {
  const megabytes = bytes / 1_000_000;
  const [value, unit] = megabytes >= 1 ? [megabytes, "MB"] : [bytes / 1_000, "kB"];
  return `${value.toLocaleString(language, { maximumFractionDigits: value < 10 ? 1 : 0 })} ${unit}`;
}

const IS_MAC = /Mac/.test(navigator.userAgent);

export const systemName = () => (IS_MAC ? "mac" : /Windows/.test(navigator.userAgent) ? "windows" : "linux");

/** Tastenkürzel, wie es auf der Tastatur steht: „⌘K“ oder „Strg+K“ */
export const shortcut = (key: string) => (IS_MAC ? `⌘${key}` : `Strg+${key}`);
