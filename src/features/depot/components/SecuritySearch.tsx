import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { AssetClass } from "@/db/types";
import { BENCHMARKS } from "@/lib/portfolio/benchmarks";
import { getQuoteSettings, searchSecurities } from "@/lib/quotes";
import { cn } from "@/lib/utils";
import type { SecurityValue } from "./SecurityFields";

interface Props {
  /** Eigene und schon bekannte Wertpapiere, stehen vor den Treffern aus dem Netz */
  known: SecurityValue[];
  /** Schon gewählt, taucht nicht mehr auf */
  exclude?: string[];
  onPick: (security: SecurityValue) => void;
  placeholder?: string;
  autoFocus?: boolean;
}

interface Option extends SecurityValue {
  detail: string;
}

const MIN_ONLINE_CHARS = 2;
const TYPING_PAUSE_MS = 300;

/** Wertpapier über Name, ISIN oder Kürzel finden, auch wenn man es nicht besitzt. */
export function SecuritySearch({ known, exclude = [], onPick, placeholder, autoFocus }: Props) {
  const { t } = useTranslation("depot");
  const listId = useId();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const { data: quotes } = useQuery({ queryKey: ["quote-settings"], queryFn: getQuoteSettings });
  const canSearch = quotes?.enabled === true && quotes.providerId === "yahoo";
  const { data: found, isFetching, isError } = useQuery({
    queryKey: ["security-search", query],
    queryFn: () => searchSecurities(query),
    enabled: canSearch && query.length >= MIN_ONLINE_CHARS,
    staleTime: 60 * 60_000,
    retry: false,
  });

  const words = text.trim().toLowerCase();
  const local: Option[] = [...known, ...BENCHMARKS]
    .filter((s) => words === "" || s.name.toLowerCase().includes(words) || s.isin.toLowerCase().includes(words))
    .map((s) => ({ isin: s.isin, name: s.name, detail: s.isin }));
  const online: Option[] = words === "" || !found ? [] : found.map((m) => ({ isin: m.isin, name: m.name, detail: `${assetClassLabel(m.assetClass)} · ${m.symbol}` }));
  const seen = new Set(exclude);
  const options = [...local, ...online].filter((o) => !seen.has(o.isin) && seen.add(o.isin)).slice(0, 12);

  function assetClassLabel(assetClass: AssetClass) {
    return t(`assetClass.${assetClass}`);
  }

  function pick(option: Option | undefined) {
    if (!option) return;
    onPick({ isin: option.isin, name: option.name });
    setText("");
    setOpen(false);
  }

  function handleKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (options.length === 0 ? 0 : (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
    }
  }

  const hint = isError ? t("search.failed") : words !== "" && options.length === 0 && !isFetching && query === text.trim() ? t(canSearch ? "search.nothing" : "search.offline") : null;
  return (
    <div className="relative w-full max-w-md" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden="true" />
      <Input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
        aria-label={placeholder ?? t("search.placeholder")}
        placeholder={placeholder ?? t("search.placeholder")}
        autoComplete="off"
        autoFocus={autoFocus}
        className="pl-9 pr-9"
        value={text}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={handleKey}
      />
      {isFetching && <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-subtle" aria-hidden="true" />}
      {open && (options.length > 0 || hint) && (
        <div className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-80 overflow-y-auto rounded-control border border-border bg-popover p-1 shadow-raised">
          <ul id={listId} role="listbox">
            {options.map((option, i) => (
              <li
                key={option.isin}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={cn("cursor-default rounded-[8px] px-3 py-2 text-sm", i === active && "bg-fill")}
                onMouseEnter={() => setActive(i)}
                // Vor dem Verlassen des Feldes, sonst schließt sich die Liste unter dem Klick.
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(option);
                }}
              >
                <span className="block truncate text-ink">{option.name}</span>
                <span className="block truncate text-xs text-subtle">{option.detail}</span>
              </li>
            ))}
          </ul>
          {hint && <p className="px-3 py-2 text-sm text-subtle">{hint}</p>}
        </div>
      )}
    </div>
  );
}
