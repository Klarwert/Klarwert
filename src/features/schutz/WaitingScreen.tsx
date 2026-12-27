import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ThesariumMark } from "@/components/ThesariumMark";
import { systemName } from "@/lib/utils";

/** So lange dauert ein normaler Start höchstens. Vorher bleibt das Fenster ruhig. */
const PATIENCE_MS = 1_000;

/**
 * Fragt das System nach dem Schlüsselbund, wartet der Start, bis jemand antwortet. Ohne Erklärung sähe
 * man daneben nur ein leeres Fenster.
 */
export function WaitingScreen({ forKey }: { forKey: boolean }) {
  const { t } = useTranslation("schutz");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="flex h-screen bg-canvas p-6 text-ink">
      {visible && (
        <main className="m-auto w-full max-w-[380px] text-center" role="status">
          <ThesariumMark className="mx-auto size-14 rounded-[14px] shadow-raised" />
          <h1 className="mt-6 text-[22px] font-semibold tracking-tight">{t("waiting.title")}</h1>
          {forKey && <p className="mt-2 text-sm leading-relaxed text-subtle">{t(systemName() === "mac" ? "waiting.mac" : "waiting.other")}</p>}
        </main>
      )}
    </div>
  );
}
