import { useEffect, useState } from "react";

/** Gibt einen Wert erst weiter, wenn er sich eine Weile nicht geändert hat, zum Beispiel beim Tippen. */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
