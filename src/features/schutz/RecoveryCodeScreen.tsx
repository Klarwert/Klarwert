import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ThesariumMark } from "@/components/ThesariumMark";
import { forgetRenewedCode, renewedCode } from "@/lib/protection";
import { RecoveryCodeSteps } from "./RecoveryCodeSteps";

/**
 * Steht einmal vor der App. Es gibt kein Konto und keinen Server, über den man seine Daten
 * zurückbekäme, deshalb lässt sich dieser Schritt nicht überspringen. Nach dem Erneuern steht hier der neue Code.
 */
export function RecoveryCodeScreen({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation("schutz");
  const [left] = useState(renewedCode);
  return (
    <div className="flex h-screen overflow-y-auto bg-canvas p-6 text-ink">
      <main className="m-auto w-full max-w-[420px]">
        <ThesariumMark className="mx-auto size-14 rounded-[14px] shadow-raised" />
        <h1 className="mt-6 text-center text-[22px] font-semibold tracking-tight">{t(left === null ? "code.screenTitle" : "code.renewedTitle")}</h1>
        <p className="mx-auto mb-6 mt-2 text-center text-sm leading-relaxed text-subtle">{t(left === null ? "code.screenText" : "code.renewedText")}</p>
        {!!left && <p className="mb-6 rounded-control bg-warning/15 px-3 py-2 text-sm text-ink">{t("code.renewedLeft", { count: left })}</p>}
        <RecoveryCodeSteps
          onDone={() => {
            forgetRenewedCode();
            onDone();
          }}
        />
      </main>
    </div>
  );
}
