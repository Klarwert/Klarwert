import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { thesariumDevWeb } from "./scripts/dev-web.mjs";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "web" ? [thesariumDevWeb()] : [])],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },

  build: {
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("read-excel-file")) {
              return "vendor-xlsx";
            }
            if (id.includes("lucide-react")) {
              return "vendor-icons";
            }
            // Nur auf einzelnen Seiten gebraucht: diese Pakete landen beim Code, der sie benutzt.
            if (/react-day-picker|date-fns|@dnd-kit|papaparse|cmdk/.test(id)) {
              return undefined;
            }
            if (id.includes("@radix-ui")) {
              return "vendor-ui";
            }
            return "vendor";
          }
          if (id.includes("/db/migrations/") && id.includes(".sql")) {
            return "migrationen";
          }
        },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    // Die Browser-Vorschau hat Zugriff auf die Testdaten und bleibt immer auf diesem Rechner.
    host: (mode !== "web" && host) || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));

