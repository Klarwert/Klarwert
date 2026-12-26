import { useSyncExternalStore } from "react";
import { getQuoteProgress, subscribeQuoteProgress } from "@/lib/quotes/progress";

/** Stand des Kursabrufs, auch wenn er im Hintergrund läuft. */
export const useQuoteProgress = () => useSyncExternalStore(subscribeQuoteProgress, getQuoteProgress);
