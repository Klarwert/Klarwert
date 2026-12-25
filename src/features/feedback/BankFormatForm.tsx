import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bankProfileFileUrl, bankProfileIssueUrl, buildBankProfile } from "@/lib/contribute";
import { showErrorToast } from "@/lib/errorToast";
import type { ColumnRole } from "@/lib/import/bankProfiles";
import type { FileFormat } from "@/lib/import/fileFormat";

/** Zeigt alles, was geteilt wird, bevor es im Browser landet. */
export function BankFormatForm({ format, onDone }: { format: FileFormat; onDone: () => void }) {
  const { t } = useTranslation(["feedback", "app"]);
  const [name, setName] = useState("");
  const profile = buildBankProfile(format, name);
  if (!profile) return <p className="rounded-control bg-fill px-3 py-2 text-sm text-ink">{t("bank.notShareable")}</p>;

  const roleOf = Object.fromEntries(Object.entries(profile.column_map).map(([role, header]) => [header, role as ColumnRole]));
  const go = (url: string) =>
    void openUrl(url)
      .then(onDone)
      .catch((e: unknown) => showErrorToast(e instanceof Error ? e : String(e)));

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="bank-format-name">{t("bank.name")}</Label>
        <Input id="bank-format-name" autoFocus value={name} maxLength={80} placeholder={t("bank.namePlaceholder")} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm text-ink">{t("bank.shared")}</p>
        <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          {profile.headers.map((header, i) => (
            <li key={i} className="rounded-full bg-fill px-2.5 py-1 text-xs text-ink">
              {header}
              {roleOf[header] && <span className="text-subtle"> → {t(`app:import.roles.${roleOf[header]}`)}</span>}
            </li>
          ))}
        </ul>
        <p className="text-xs text-subtle">
          {t("bank.noBookings")} {t("public")}
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <button type="button" className="text-left text-sm text-brand hover:underline disabled:opacity-50" disabled={!name.trim()} onClick={() => go(bankProfileFileUrl(profile))}>
          {t("asChange")}
        </button>
        <Button disabled={!name.trim()} onClick={() => go(bankProfileIssueUrl(profile))}>
          {t("continue")}
        </Button>
      </div>
    </div>
  );
}
