import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import i18n from "@/i18n";
import { ENABLE_BANKING_CONSENTS_URL } from "@/lib/sync/providers/enableBanking";

/** Freigaben dieser Banken ließen sich nicht beenden. Der Hinweis bleibt stehen, denn von Thesarium aus geht es jetzt nicht mehr. */
export function showApprovalNotice(names: string[]): void {
  toast.warning(i18n.t("sync:approval.left", { names: names.join(", ") }), {
    id: "approval-left",
    duration: Infinity,
    closeButton: true,
    action: { label: i18n.t("sync:enableBanking.setup.open"), onClick: () => void openUrl(ENABLE_BANKING_CONSENTS_URL) },
  });
}
