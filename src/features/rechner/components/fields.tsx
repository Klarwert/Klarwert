import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useCurrencySymbol } from "@/lib/money";
import { cn } from "@/lib/utils";

interface FieldProps {
  label: string;
  info?: string;
  hint?: ReactNode;
}

function Field({ id, label, info, hint, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col justify-end gap-1.5">
      <div className="flex items-center gap-1">
        <Label htmlFor={id} className="leading-tight">{label}</Label>
        {info && <InfoTooltip text={info} />}
      </div>
      {children}
      {hint && <p className="text-xs text-subtle">{hint}</p>}
    </div>
  );
}

function WithUnit({ unit, children }: { unit: string; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-subtle" aria-hidden="true">{unit}</span>
    </div>
  );
}

interface TextFieldProps extends FieldProps {
  value: string;
  onChange: (value: string) => void;
}

export function EuroField({ value, onChange, ...field }: TextFieldProps) {
  const id = useId();
  const currency = useCurrencySymbol();
  return (
    <Field id={id} {...field}>
      <WithUnit unit={currency}>
        <AmountInput id={id} value={value} onChange={onChange} className="pr-8" />
      </WithUnit>
    </Field>
  );
}

export function NumberField({ value, onChange, unit = "%", ...field }: TextFieldProps & { unit?: string }) {
  const id = useId();
  return (
    <Field id={id} {...field}>
      <WithUnit unit={unit}>
        <Input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} className={unit.length > 2 ? "pr-14" : "pr-8"} />
      </WithUnit>
    </Field>
  );
}

export function SelectField({ value, onChange, options, placeholder, ...field }: TextFieldProps & { options: { value: string; label: string }[]; placeholder?: string }) {
  const id = useId();
  return (
    <Field id={id} {...field}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

export function SwitchField({ checked, onChange, label, info }: { checked: boolean; onChange: (checked: boolean) => void; label: string; info?: string }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-1">
        <Label htmlFor={id} className="font-normal">{label}</Label>
        {info && <InfoTooltip text={info} />}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** Eingaben links, Ergebnis rechts. */
export function CalculatorLayout({ title, inputs, children }: { title: string; inputs: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[316px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)]">
      {/* Bleibt beim Scrollen stehen, damit man beim Ändern das Ergebnis sieht. */}
      <section className="card space-y-4 p-5 lg:sticky lg:top-0 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {inputs}
      </section>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}

export const FieldRow = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

/** Annahmen, die für die meisten schon passen. Bleiben zugeklappt, bis jemand sie braucht. */
export function MoreFields({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Collapsible className="border-t border-border pt-3">
      <CollapsibleTrigger className="group flex w-full items-center gap-1.5 rounded-control py-1 text-sm font-medium text-ink">
        <ChevronRight className="size-4 text-subtle transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 pt-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** Die Ergebnisse nebeneinander in einer Karte. Wird es eng, rutschen sie untereinander. */
export const ResultStrip = ({ children }: { children: ReactNode }) => (
  <div className="card overflow-hidden">
    {/* Der Rand links wird abgeschnitten, sichtbar bleiben nur die Linien dazwischen. */}
    <div className="-ml-px grid [grid-template-columns:repeat(auto-fit,minmax(128px,1fr))]">{children}</div>
  </div>
);

export function ResultTile({ label, info, value, note, tone }: { label: string; info?: string; value: string; note?: string; tone?: "positive" | "negative" }) {
  return (
    <div className="min-w-0 border-l border-border/60 px-5 py-4">
      <div className="flex items-center gap-1 text-xs text-subtle">
        {label}
        {info && <InfoTooltip text={info} />}
      </div>
      <div className={cn("num mt-1 text-xl font-semibold tracking-tight text-ink", tone === "positive" && "text-positive", tone === "negative" && "text-negative")}>{value}</div>
      {note && <p className="num mt-0.5 text-xs text-subtle">{note}</p>}
    </div>
  );
}
