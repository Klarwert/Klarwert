/** Der Code ist lang. Zwei Zeilen zeigen ihn ganz, damit man ihn mit dem Zettel vergleichen kann. */
export function CodeInput({ id, value, onChange, describedBy }: { id: string; value: string; onChange: (value: string) => void; describedBy?: string }) {
  return (
    <textarea
      id={id}
      rows={2}
      autoFocus
      autoComplete="off"
      autoCapitalize="characters"
      spellCheck={false}
      placeholder="XXXX-XXXX-XXXX-XXXX XXXX-XXXX-XXXX"
      aria-describedby={describedBy}
      className="block w-full resize-none rounded-control border border-transparent bg-ink/[0.05] px-3 py-2.5 dark:bg-fill text-center font-mono text-sm uppercase leading-relaxed tracking-wide text-ink placeholder:text-subtle/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
