import type { ImportWizardState } from "../useImportWizard";

/** Nur wenn die Zeile mit den Spaltennamen nicht erkannt wurde: Zeile anklicken. */
export function HeaderStep({ wizard }: { wizard: ImportWizardState }) {
  return (
    <div className="overflow-auto rounded-control border border-border">
      <table className="w-full text-xs">
        <tbody>
          {wizard.grid?.grid.slice(0, 15).map((row, i) => (
            <tr key={i} onClick={() => wizard.selectHeaderRow(i)} className="cursor-pointer border-b border-border last:border-0 hover:bg-accent">
              <td className="w-8 p-2 text-center">
                <button type="button" className="num font-medium text-brand">
                  {i + 1}
                </button>
              </td>
              {row.map((cell, j) => (
                <td key={j} className="p-2 text-ink">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
