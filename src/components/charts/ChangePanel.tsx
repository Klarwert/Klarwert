import { useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { formatEur, formatEurSigned } from "@/lib/money";
import { cn } from "@/lib/utils";

export interface ChangeRow {
  key: string;
  label: string;
  detail?: string;
  cents: number;
  /** Ein Betrag ohne Gut oder Schlecht, zum Beispiel ein Kauf */
  neutral?: boolean;
  onClick?: () => void;
}

interface ChangePanelProps {
  /** Tag oder Zeitraum */
  title: string;
  totalCents: number;
  note?: string;
  sections: { title?: string; rows: ChangeRow[] }[];
  onClose: () => void;
}

const PREVIEW = 5;

/** Steht unter einer Kurve und sagt, was sich an der angeklickten Stelle geändert hat. */
export function ChangePanel({ title, totalCents, note, sections, onClose }: ChangePanelProps) {
  const { t } = useTranslation("app");
  return (
    <section className="mt-4 rounded-control bg-fill/50 p-4" aria-live="polite">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="num text-sm font-medium text-ink">
            {title} <Signed cents={totalCents} />
          </h3>
          {note && <p className="num mt-0.5 text-xs text-subtle">{note}</p>}
        </div>
        <Button variant="ghost" size="icon" className="-mr-1.5 -mt-1.5 size-7 text-subtle" aria-label={t("common.close")} onClick={onClose}>
          <X className="size-3.5" />
        </Button>
      </div>
      <div className="mt-2 grid grid-cols-1 gap-x-8 gap-y-3 md:grid-flow-col md:auto-cols-fr">
        {sections
          .filter((section) => section.rows.length > 0)
          .map((section) => (
            <Rows key={section.title ?? ""} {...section} />
          ))}
      </div>
      {sections.every((section) => section.rows.length === 0) && <p className="text-sm text-subtle">{t("change.nothing")}</p>}
    </section>
  );
}

function Rows({ title, rows }: { title?: string; rows: ChangeRow[] }) {
  const { t } = useTranslation("app");
  const [showAll, setShowAll] = useState(false);
  return (
    <div className="min-w-0">
      {title && <h4 className="mb-0.5 text-xs text-subtle">{title}</h4>}
      <ul>
        {(showAll ? rows : rows.slice(0, PREVIEW)).map((row) => {
          const content = (
            <>
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-ink">{row.label}</span>
                {row.detail && <span className="num block truncate text-xs text-subtle">{row.detail}</span>}
              </span>
              {row.neutral ? <span className="num shrink-0 text-ink">{formatEur(Math.abs(row.cents))}</span> : <Signed cents={row.cents} />}
            </>
          );
          return (
            <li key={row.key} className="text-sm">
              {row.onClick ? (
                <button type="button" className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-control px-2 py-1.5 hover:bg-fill" onClick={row.onClick}>
                  {content}
                </button>
              ) : (
                <div className="flex items-center gap-3 py-1.5">{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > PREVIEW && (
        <button type="button" className="mt-1 text-xs font-medium text-brand" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t("change.less") : t("change.more", { count: rows.length - PREVIEW })}
        </button>
      )}
    </div>
  );
}

function Signed({ cents }: { cents: number }) {
  return <span className={cn("num shrink-0", cents > 0 ? "text-positive" : cents < 0 ? "text-negative" : "text-subtle")}>{formatEurSigned(cents)}</span>;
}
