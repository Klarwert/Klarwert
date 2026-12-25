import { useTranslation } from "react-i18next";
import { KlarwertMark } from "@/components/KlarwertMark";
import { RecoveryCodeSteps } from "./RecoveryCodeSteps";

/**
 * Steht einmal vor der App. Es gibt kein Konto und keinen Server, über den man seine Daten
 * zurückbekäme, deshalb lässt sich dieser Schritt nicht überspringen.
 */
export function RecoveryCodeScreen({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation("schutz");
  return (
    <div className="flex h-screen overflow-y-auto bg-canvas p-6 text-ink">
      <main className="m-auto w-full max-w-[420px]">
        <KlarwertMark className="mx-auto size-14 rounded-[14px] shadow-raised" />
        <h1 className="mt-6 text-center text-[22px] font-semibold tracking-tight">{t("code.screenTitle")}</h1>
        <p className="mx-auto mb-6 mt-2 text-center text-sm leading-relaxed text-subtle">{t("code.screenText")}</p>
        <RecoveryCodeSteps onDone={onDone} />
      </main>
    </div>
  );
}
