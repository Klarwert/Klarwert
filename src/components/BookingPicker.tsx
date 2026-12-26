import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listTransactions, type TransactionFilter, type TransactionWithTags } from "@/db/repositories/transactions";
import { useDebounced } from "@/hooks/useDebounced";
import { senderKey } from "@/lib/contractPatterns";
import { formatDate } from "@/lib/dates";
import { realCounterparty, shownPayee } from "@/lib/merchant-match";
import { formatEur } from "@/lib/money";
import { payeeName } from "@/lib/payeeName";
import { useSettingsStore } from "@/stores/settingsStore";

const MAX_HITS = 5;

interface BookingPickerProps {
  label: string;
  placeholder: string;
  /** Steht da, wenn nichts passt */
  none: string;
  filter?: TransactionFilter;
  onPick: (booking: TransactionWithTags) => void;
}

/** Sucht eine Buchung als Vorlage. Je Absender steht nur die neueste da. */
export function BookingPicker({ label, placeholder, none, filter, onPick }: BookingPickerProps) {
  const id = useId();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [query, setQuery] = useState("");
  const search = useDebounced(query.trim(), 150);
  const { data: bookings } = useQuery({
    queryKey: ["transactions", "picker", search, filter],
    queryFn: () => listTransactions({ ...filter, search, limit: 200 }),
    enabled: search.length >= 2,
  });

  const hits = useMemo(() => {
    const bySender = new Map<string, TransactionWithTags>();
    for (const booking of bookings ?? []) {
      const key = `${booking.amount_cents > 0}|${senderKey(realCounterparty(booking))}`;
      if (!bySender.has(key)) bySender.set(key, booking);
    }
    return [...bySender.values()].slice(0, MAX_HITS);
  }, [bookings]);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
        <Input id={id} className="pl-9" value={query} placeholder={placeholder} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {search.length >= 2 && bookings && (
        <div className="overflow-hidden rounded-control border border-border">
          {hits.map((booking) => {
            const { name, via } = shownPayee(booking);
            return (
              <button
                key={booking.id}
                type="button"
                onClick={() => {
                  setQuery("");
                  onPick(booking);
                }}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-fill focus-visible:bg-fill focus-visible:outline-none"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{payeeName(name)}</span>
                  <span className="block text-xs text-subtle">{[formatDate(booking.booking_date, dateFormat), via].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="num shrink-0 text-ink">{formatEur(booking.amount_cents)}</span>
              </button>
            );
          })}
          {hits.length === 0 && <p className="px-3 py-2 text-xs text-subtle">{none}</p>}
        </div>
      )}
    </div>
  );
}
