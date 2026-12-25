import "@/lib/zodSetup";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import "./i18n";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { showErrorToast } from "@/lib/errorToast";

// Viele Aktionen laufen im Hintergrund. Schlägt eine fehl, soll das nicht unbemerkt bleiben.
window.addEventListener("unhandledrejection", ({ reason }) => {
  if (reason instanceof DOMException && reason.name === "AbortError") return;
  showErrorToast(reason instanceof Error ? reason : String(reason));
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
