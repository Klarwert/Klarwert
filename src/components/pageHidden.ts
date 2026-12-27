import { createContext } from "react";

/** Ob die Seite gerade verdeckt im Hintergrund steht (siehe `AppShell`). Dann zeigt sie auch keine Seitenfenster. */
export const PageHiddenContext = createContext(false);
