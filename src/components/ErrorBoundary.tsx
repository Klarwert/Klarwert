import { Component, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import i18n from "@/i18n";
import { Button } from "@/components/ui/button";
import { reportUrl } from "@/lib/contribute";
import { showErrorToast } from "@/lib/errorToast";
import { safeErrorText } from "@/lib/personalData";

interface Props {
  children: ReactNode;
  /** Für Dialoge über der Seite: nur eine Meldung, die Seite darunter bleibt benutzbar. */
  overlay?: boolean;
}

/** Die Meldung landet öffentlich auf GitHub. Könnten Daten darin stehen, bleibt nur die Art des Fehlers. */
function crashText(error: Error): string {
  const text = safeErrorText(error);
  return text === error.message ? text : `${text}\n\n${i18n.t("app:crash.withheld")}`;
}

/** Direkt in den Browser: Nach einem Absturz ist der Feedback-Dialog vielleicht selbst nicht mehr da. */
const report = async (error: Error) => openUrl(reportUrl("bug", crashText(error), await getVersion()));

/** Fängt Anzeigefehler ab, damit ein Fehler auf einer Seite nicht die ganze App leer lässt. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    if (this.props.overlay) showErrorToast(error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.overlay) return null;
    return (
      <div role="alert" className="card mx-auto mt-16 max-w-md space-y-3 p-6 text-center">
        <h2 className="text-lg font-semibold tracking-tight text-ink">{i18n.t("app:crash.title")}</h2>
        <p className="text-sm text-subtle">{i18n.t("app:crash.text")}</p>
        <p className="select-text break-words rounded-control bg-fill p-3 text-left font-mono text-xs text-subtle">{error.message}</p>
        <div className="flex justify-center gap-2">
          <Button variant="ghost" onClick={() => void report(error)}>
            {i18n.t("app:crash.report")}
          </Button>
          <Button onClick={() => this.setState({ error: null })}>{i18n.t("app:crash.retry")}</Button>
        </div>
      </div>
    );
  }
}
