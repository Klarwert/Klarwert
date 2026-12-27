import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSetting } from "@/db/repositories/settings";
import { showErrorToast } from "@/lib/errorToast";
import { findUpdate, offerUpdate, setUpdateSearch } from "@/lib/updater";
import { useSettingsStore } from "@/stores/settingsStore";

const loadOpen = async () => (await getSetting("update_question_done")) !== "1" && (await getSetting("check_updates_on_startup")) !== "1";

/** Fragt einmal, ob Thesarium nach Updates suchen darf. Ohne Ja fragt es niemanden im Netz, neue Versionen blieben sonst unbemerkt. */
export function UpdateQuestion() {
  const { t } = useTranslation("app");
  const queryClient = useQueryClient();
  const demo = useSettingsStore((s) => s.demoData);
  const { data: open } = useQuery({ queryKey: ["setting", "update_question_open"], queryFn: loadOpen });
  if (!open || demo) return null;

  async function answer(on: boolean) {
    try {
      await setUpdateSearch(on);
      await queryClient.invalidateQueries({ queryKey: ["setting"] });
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
      return;
    }
    // Ohne Internet meldet sich die Suche einfach beim nächsten Start.
    const version = on ? await findUpdate().catch(() => null) : null;
    if (version) offerUpdate(version);
  }

  return (
    <div className="px-4 pt-2 lg:px-8">
      <section aria-labelledby="update-question" className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-4 gap-y-3 rounded-control bg-brand/10 py-3 pl-4 pr-3 text-sm text-ink">
        <Download className="size-4 shrink-0 text-brand" aria-hidden="true" />
        <div className="min-w-[280px] flex-1">
          <h2 id="update-question" className="font-medium">
            {t("update.question")}
          </h2>
          <p className="mt-0.5 text-xs text-subtle">{t("update.questionHint")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => void answer(false)}>
            {t("update.no")}
          </Button>
          <Button size="sm" onClick={() => void answer(true)}>
            {t("update.yes")}
          </Button>
        </div>
      </section>
    </div>
  );
}
