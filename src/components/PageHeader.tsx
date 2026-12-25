import { Fragment, type ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  /** Kurze Angaben unter dem Titel, mit Punkt getrennt. Leere fallen weg. */
  details?: ReactNode[];
  /** Knöpfe rechts */
  children?: ReactNode;
}

/** Kopf jeder Seite. Wird es eng, rutschen die Knöpfe unter den Titel. */
export function PageHeader({ title, details = [], children }: PageHeaderProps) {
  const shown = details.filter(Boolean);
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-64">
        <h1 className="page-title">{title}</h1>
        {shown.length > 0 && (
          <p className="mt-1 text-sm text-subtle">
            {shown.map((detail, i) => (
              <Fragment key={i}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                <span className="num">{detail}</span>
              </Fragment>
            ))}
          </p>
        )}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}
