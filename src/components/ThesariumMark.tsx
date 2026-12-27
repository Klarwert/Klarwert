import icon from "@/assets/thesarium-icon.svg";

/** App-Symbol. Es ist überall dasselbe, damit man Thesarium im Dock und in der App wiedererkennt. */
export function ThesariumMark({ className }: { className?: string }) {
  return <img src={icon} alt="" draggable={false} className={className} />;
}

/** App-Symbol mit Schriftzug, für Seitenleiste und Startbildschirme. */
export function ThesariumLogo({ className, labelClassName }: { className?: string; labelClassName?: string }) {
  return (
    <span className={`flex items-center gap-3 ${className || ""}`}>
      <ThesariumMark className="size-7 shrink-0" />
      <span className={`text-[18px] font-semibold leading-none tracking-[-0.03em] text-ink ${labelClassName ?? ""}`}>Thesarium</span>
    </span>
  );
}
