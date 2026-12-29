import { defineConfig } from "vitest/config";
import path from "node:path";

// Nicht UTC: Fehler bei Kalendertagen fallen nur in einer verschobenen Zeitzone auf.
process.env.TZ = "Europe/Berlin";

// Nur diese Tests brauchen einen nachgebauten Browser. Alle anderen laufen ohne ihn viel schneller.
const BROWSER_TESTS = ["src/**/*.test.tsx", "src/lib/import/parseFile.test.ts"];

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    projects: [
      { extends: true, test: { name: "logik", environment: "node", include: ["src/**/*.test.ts"], exclude: BROWSER_TESTS, setupFiles: ["./src/test/german.ts"] } },
      { extends: true, test: { name: "oberflaeche", environment: "jsdom", include: BROWSER_TESTS, setupFiles: ["./src/test/german.ts", "./vitest.setup.ts"] } },
    ],
  },
});
