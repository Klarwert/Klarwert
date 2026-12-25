interface ComingSoonPageProps {
  title: string;
}

/** Platzhalter für Seiten außerhalb des Phase-1-Umfangs (siehe CLAUDE.md Phasenplan). */
export function ComingSoonPage({ title }: ComingSoonPageProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
      <h1 className="page-title">{title}</h1>
      <p className="text-sm text-subtle">Diese Seite folgt in einer späteren Phase.</p>
    </div>
  );
}
