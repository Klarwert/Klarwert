import { Input } from "@/components/ui/input";

/**
 * Textfeld, das beim Verlassen oder mit Enter speichert. Würde jeder Buchstabe gespeichert und neu geladen,
 * springt der Cursor. Leer gelassen, kommt der alte Text zurück.
 */
export function SavedInput({ value, onSave, label, className }: { value: string; onSave: (value: string) => void; label: string; className?: string }) {
  return (
    <Input
      key={value}
      defaultValue={value}
      aria-label={label}
      className={className}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={(e) => {
        const next = e.target.value.trim();
        if (next === "") e.target.value = value;
        else if (next !== value) onSave(next);
      }}
    />
  );
}
