import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { showErrorToast } from "@/lib/errorToast";
import {
  getQuoteSettings,
  hasAlpacaAccess,
  saveQuoteSettings,
  type PriceProviderId,
  type QuoteSettings as Settings,
} from "@/lib/quotes";
import { saveAlpaca } from "@/lib/sync/vault";

const PROVIDERS = ["yahoo", "alpaca"] as const satisfies PriceProviderId[];

/** Kursabruf: aus, bis der Nutzer dem Abruf bei einem fremden Dienst zugestimmt hat. */
export function QuoteSettings() {
  const { t } = useTranslation("profil");
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const { data: settings } = useQuery({ queryKey: ["quote-settings"], queryFn: getQuoteSettings });
  if (!settings) return null;

  const enabled = settings.enabled && settings.providerId !== "manual";
  const provider = settings.providerId === "manual" ? "yahoo" : settings.providerId;

  async function save(change: Partial<Settings>) {
    if (!settings) return;
    try {
      await saveQuoteSettings({ ...settings, providerId: provider, ...change });
      await queryClient.invalidateQueries({ queryKey: ["quote-settings"] });
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <SettingsGroup title={t("quotes.title")} description={t("quotes.description")}>
      <SettingsRow label={t("quoteSettings.title")} htmlFor="quotes-enabled" hint={t("quoteSettings.privacyNote")}>
        <Switch id="quotes-enabled" checked={enabled} onCheckedChange={(on) => (on && !settings.privacyAccepted ? setAsking(true) : void save({ enabled: on }))} />
      </SettingsRow>
      {enabled && (
        <SettingsRow
          label={t("quoteSettings.providerLabel")}
          htmlFor="quote-provider"
          hint={`${t(`quoteSettings.providers.${provider}.description`)} ${t(`quoteSettings.providers.${provider}.privacyNote`)}`}
        >
          <Select value={provider} onValueChange={(v) => void save({ providerId: v as PriceProviderId })}>
            <SelectTrigger id="quote-provider" className="w-[190px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROVIDERS.map((id) => (
                <SelectItem key={id} value={id}>
                  {t(`quoteSettings.providers.${id}.label`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      )}
      {enabled && provider === "alpaca" && <AlpacaForm />}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        variant="positive"
        title={t("quoteSettings.privacyTitle")}
        description={t(`quoteSettings.providers.${provider}.privacyNote`)}
        confirmLabel={t("quoteSettings.acceptAndEnable")}
        cancelLabel={t("quoteSettings.cancel")}
        onConfirm={() => void save({ enabled: true, privacyAccepted: true, directoryAccepted: provider === "yahoo" })}
      />
    </SettingsGroup>
  );
}

function AlpacaForm() {
  const { t } = useTranslation("profil");
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    hasAlpacaAccess().then(setSaved, (e: unknown) => showErrorToast(e instanceof Error ? e : String(e)));
  }, []);

  async function handleSave() {
    try {
      await saveAlpaca(key.trim(), secret.trim());
      setKey("");
      setSecret("");
      setSaved(true);
      toast.success(t("quoteSettings.settingsSavedToast"));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <div className="max-w-sm space-y-3 py-4">
      {saved && <p className="text-sm text-ink">{t("quoteSettings.apiKeySaved")}</p>}
      <div className="space-y-1.5">
        <Label htmlFor="alpaca-key">{t("quoteSettings.apiKeyLabel")}</Label>
        <Input id="alpaca-key" value={key} autoComplete="off" onChange={(e) => setKey(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="alpaca-secret">{t("quoteSettings.apiSecretLabel")}</Label>
        <Input id="alpaca-secret" type="password" value={secret} autoComplete="off" onChange={(e) => setSecret(e.target.value)} />
      </div>
      <p className="text-xs text-subtle">{t("quoteSettings.apiKeyStorageNote")}</p>
      <Button variant="outline" disabled={!key.trim() || !secret.trim()} onClick={() => void handleSave()}>
        {t("quoteSettings.saveSettings")}
      </Button>
    </div>
  );
}
