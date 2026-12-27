import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { PasswordDialog } from "@/features/schutz/PasswordDialog";
import { useProtectionStore } from "@/stores/protectionStore";
import { useBankConnections } from "./useSync";

const KEY = ["setting", "password_advice_done"] as const;

/** Vor der ersten Bank lohnt sich ein App-Passwort am meisten. Gefragt wird nur einmal. `undefined`, solange das unklar ist. */
export function usePasswordAdvice(relevant: boolean): { open: boolean | undefined; dismiss: () => void } {
  const queryClient = useQueryClient();
  const hasPassword = useProtectionStore((s) => s.status?.place === "password");
  const { data: banks } = useBankConnections();
  const { data: done } = useQuery({ queryKey: KEY, queryFn: () => getSetting("password_advice_done") });
  const known = banks !== undefined && done !== undefined;
  return {
    open: !relevant || hasPassword ? false : known ? banks.length === 0 && done !== "1" : undefined,
    dismiss: () => void setSetting("password_advice_done", "1").then(() => queryClient.invalidateQueries({ queryKey: KEY })),
  };
}

export function PasswordAdvice({ onLater }: { onLater: () => void }) {
  const { t } = useTranslation("sync");
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex gap-3">
        <LockKeyhole className="mt-0.5 size-5 shrink-0 text-brand" strokeWidth={1.8} aria-hidden="true" />
        <div className="space-y-1 text-sm">
          <p className="font-medium text-ink">{t("passwordAdvice.title")}</p>
          <p className="leading-relaxed text-subtle">{t("passwordAdvice.text")}</p>
        </div>
      </div>
      <Button className="w-full" onClick={() => setChoosing(true)}>
        {t("passwordAdvice.set")}
      </Button>
      <Button variant="ghost" className="w-full" onClick={onLater}>
        {t("passwordAdvice.later")}
      </Button>
      <p className="text-center text-xs text-subtle">{t("passwordAdvice.where")}</p>
      {choosing && <PasswordDialog action="set" onClose={() => setChoosing(false)} />}
    </div>
  );
}
