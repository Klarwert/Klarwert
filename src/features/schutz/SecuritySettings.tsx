import { useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { setSetting } from "@/db/repositories/settings";
import { shortcut } from "@/lib/utils";
import { useProtectionStore } from "@/stores/protectionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { PasswordDialog, type PasswordAction } from "./PasswordDialog";
import { RecoveryCodeDialog } from "./RecoveryCodeDialog";
import { lockNow } from "./useAutoLock";
import { useRecoveryCodeNoted } from "./useRecoveryCode";

const MINUTES = ["1", "5", "15", "60", "0"] as const;

export function SecuritySettings() {
  const { t } = useTranslation("schutz");
  const place = useProtectionStore((s) => s.status?.place) ?? "keychain";
  const autoLockMinutes = useSettingsStore((s) => s.autoLockMinutes);
  const loadSettings = useSettingsStore((s) => s.load);
  const noted = useRecoveryCodeNoted();
  const [passwordAction, setPasswordAction] = useState<PasswordAction | null>(null);
  const [showCode, setShowCode] = useState(false);
  const hasPassword = place === "password";

  return (
    <div className="space-y-8">
      <SettingsGroup title={t("settings.keyTitle")}>
        <SettingsRow
          icon={<ShieldCheck className="size-5 shrink-0 text-positive" strokeWidth={1.8} aria-hidden="true" />}
          label={t("settings.encrypted")}
          hint={t(`settings.place.${place}`)}
          info={t("settings.encryptedInfo")}
        />
        <SettingsRow
          icon={<KeyRound className={`size-5 shrink-0 ${noted === false ? "text-warning" : "text-subtle"}`} strokeWidth={1.8} aria-hidden="true" />}
          label={t("code.label")}
          hint={t(noted ? "settings.codeNoted" : "settings.codeOpen")}
        >
          <Button variant={noted === false ? "default" : "outline"} onClick={() => setShowCode(true)}>
            {t("settings.showCode")}
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t("settings.lockTitle")}>
        <SettingsRow label={t("settings.password")} hint={t(hasPassword ? "settings.passwordOn" : "settings.passwordOff")}>
          {hasPassword && (
            <Button variant="ghost" onClick={() => setPasswordAction("remove")}>
              {t("settings.remove")}
            </Button>
          )}
          <Button variant="outline" onClick={() => setPasswordAction(hasPassword ? "change" : "set")}>
            {t(hasPassword ? "settings.change" : "settings.set")}
          </Button>
        </SettingsRow>
        {hasPassword && (
          <>
            <SettingsRow label={t("settings.autoLock")} htmlFor="auto-lock">
              <Select value={String(autoLockMinutes)} onValueChange={(v) => void setSetting("auto_lock_minutes", v as (typeof MINUTES)[number]).then(loadSettings)}>
                <SelectTrigger id="auto-lock" className="w-[190px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MINUTES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`settings.minutes.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
            <SettingsRow label={t("settings.lockNow")} hint={t("settings.lockNowHint", { shortcut: shortcut("L") })}>
              <Button variant="outline" onClick={() => void lockNow()}>
                {t("settings.lockNow")}
              </Button>
            </SettingsRow>
          </>
        )}
      </SettingsGroup>

      {passwordAction && <PasswordDialog action={passwordAction} onClose={() => setPasswordAction(null)} />}
      {showCode && <RecoveryCodeDialog onClose={() => setShowCode(false)} />}
    </div>
  );
}
