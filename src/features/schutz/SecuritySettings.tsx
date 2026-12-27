import { useState } from "react";
import { KeyRound, LockKeyhole } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { setSetting } from "@/db/repositories/settings";
import { shortcut } from "@/lib/utils";
import { useProtectionStore } from "@/stores/protectionStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { ExternalConnections } from "./ExternalConnections";
import { PasswordDialog, type PasswordAction } from "./PasswordDialog";
import { RecoveryCodeDialog } from "./RecoveryCodeDialog";
import { RenewCodeDialog } from "./RenewCodeDialog";
import { SecurityStatus } from "./SecurityStatus";
import { lockNow } from "./useAutoLock";
import { useRecoveryCodeNoted } from "./useRecoveryCode";

const MINUTES = ["1", "5", "15", "60", "0"] as const;

export function SecuritySettings() {
  const { t } = useTranslation("schutz");
  const place = useProtectionStore((s) => s.status?.place) ?? "keychain";
  const autoLockMinutes = useSettingsStore((s) => s.autoLockMinutes);
  const lockWithScreen = useSettingsStore((s) => s.lockWithScreen);
  const demo = useSettingsStore((s) => s.demoData);
  const loadSettings = useSettingsStore((s) => s.load);
  const noted = useRecoveryCodeNoted();
  const [passwordAction, setPasswordAction] = useState<PasswordAction | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const hasPassword = place === "password";

  return (
    <div className="space-y-8">
      <SecurityStatus />
      <SettingsGroup title={t("settings.keyTitle")}>
        <SettingsRow
          icon={<LockKeyhole className={`size-5 shrink-0 ${place === "file" ? "text-warning" : "text-subtle"}`} strokeWidth={1.8} aria-hidden="true" />}
          label={t("settings.key")}
          hint={t(`settings.place.${place}`)}
          info={t("settings.encryptedInfo")}
        />
        <SettingsRow
          icon={<KeyRound className={`size-5 shrink-0 ${noted === false ? "text-warning" : "text-subtle"}`} strokeWidth={1.8} aria-hidden="true" />}
          label={t("code.label")}
          hint={t(noted ? "settings.codeNoted" : "settings.codeOpen")}
        >
          {noted && !demo && (
            <Button variant="ghost" onClick={() => setRenewing(true)}>
              {t("settings.renewCode")}
            </Button>
          )}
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
            <SettingsRow label={t("settings.lockWithScreen")} hint={t("settings.lockWithScreenHint")} htmlFor="lock-with-screen">
              <Switch id="lock-with-screen" checked={lockWithScreen} onCheckedChange={(on) => void setSetting("lock_with_screen", on ? "1" : "0").then(loadSettings)} />
            </SettingsRow>
            <SettingsRow label={t("settings.lockNow")} hint={t("settings.lockNowHint", { shortcut: shortcut("L") })}>
              <Button variant="outline" onClick={() => void lockNow()}>
                {t("settings.lockNow")}
              </Button>
            </SettingsRow>
          </>
        )}
      </SettingsGroup>

      <ExternalConnections />

      {passwordAction && <PasswordDialog action={passwordAction} onClose={() => setPasswordAction(null)} />}
      {showCode && <RecoveryCodeDialog onClose={() => setShowCode(false)} />}
      {renewing && <RenewCodeDialog onClose={() => setRenewing(false)} />}
    </div>
  );
}
