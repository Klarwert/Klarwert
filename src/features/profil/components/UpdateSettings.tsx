import { useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { listMerchants } from "@/db/repositories/merchants";
import { getSetting } from "@/db/repositories/settings";
import { applyCommunityData, loadCommunityData, type CommunityData } from "@/lib/communityRules";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { findUpdate, installUpdate, openChangelog, setUpdateSearch } from "@/lib/updater";

/** Neue Versionen der App und der gemeinsamen Händlerliste. Installiert wird erst nach einem Klick. */
export function UpdateSettings() {
  const { t, i18n } = useTranslation(["profil", "app"]);
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState<"app" | "community" | null>(null);
  const [installing, setInstalling] = useState(false);
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [data, setData] = useState<CommunityData | null>(null);
  const { data: version } = useQuery({ queryKey: ["app-version"], queryFn: getVersion });
  const { data: known } = useQuery({ queryKey: ["merchants", "active"], queryFn: listMerchants, select: (merchants) => merchants.length });
  const { data: auto } = useQuery({ queryKey: ["setting", "check_updates_on_startup"], queryFn: () => getSetting("check_updates_on_startup") });

  async function checkApp() {
    setChecking("app");
    try {
      const found = await findUpdate();
      setNewVersion(found);
      if (!found) toast.success(t("updateChecker.upToDate"));
    } catch {
      toast.info(t("updateChecker.checkUnavailable"));
    }
    setChecking(null);
  }

  async function install(found: string) {
    setInstalling(true);
    await installUpdate(found);
    setInstalling(false);
  }

  async function checkCommunity() {
    setChecking("community");
    try {
      const found = await loadCommunityData();
      setData(found);
      if (!found) toast.success(t("community.upToDate"));
    } catch (e) {
      showErrorToast(t("community.loadError", { error: errorText(e) }));
    }
    setChecking(null);
  }

  async function applyCommunity(found: CommunityData) {
    setChecking("community");
    try {
      await applyCommunityData(found);
      await queryClient.invalidateQueries();
      toast.success(t("community.success"));
      setData(null);
    } catch (e) {
      showErrorToast(t("community.applyError", { error: errorText(e) }));
    }
    setChecking(null);
  }

  return (
    <SettingsGroup title={t("updateChecker.title")}>
      <SettingsRow label={t("updateChecker.autoCheckLabel")} hint={t("updateChecker.autoCheckHint")} htmlFor="auto-update-check">
        <Switch id="auto-update-check" checked={auto === "1"} onCheckedChange={(on) => void setUpdateSearch(on).then(() => queryClient.invalidateQueries({ queryKey: ["setting"] }))} />
      </SettingsRow>
      <SettingsRow label={t("updateChecker.app", { version: version ?? "" })} hint={newVersion ? t("updateChecker.versionAvailable", { version: newVersion }) : t("updateChecker.appHint")}>
        {newVersion ? (
          <>
            <Button variant="ghost" onClick={() => void openChangelog()}>
              {t("app:update.notes")}
            </Button>
            <Button disabled={installing} onClick={() => void install(newVersion)}>
              {t(installing ? "updateChecker.installing" : "app:update.install")}
            </Button>
          </>
        ) : (
          <Button variant="outline" disabled={checking !== null} onClick={() => void checkApp()}>
            {t(checking === "app" ? "updateChecker.checking" : "updateChecker.checkButton")}
          </Button>
        )}
      </SettingsRow>
      <SettingsRow label={t("communityData.title")} hint={[t("communityData.description"), !!known && t("communityData.known", { number: known.toLocaleString(i18n.language) })].filter(Boolean).join(" ")}>
        {!data && (
          <Button variant="outline" disabled={checking !== null} onClick={() => void checkCommunity()}>
            {t(checking === "community" ? "updateChecker.checking" : "updateChecker.checkButton")}
          </Button>
        )}
      </SettingsRow>
      {data && (
        <div className="space-y-3 py-4">
          <p className="text-sm text-ink">
            {t("community.found", { merchants: data.merchants.merchants.length, banks: data.banks.profiles.length, version: data.merchants.source_version })} {t("community.keepsOwn")}
          </p>
          <details className="text-sm text-subtle">
            <summary className="cursor-pointer">{t("community.preview")}</summary>
            <p className="mt-2 max-h-52 overflow-y-auto text-xs leading-relaxed">{[...data.banks.profiles.map((p) => p.name), ...data.merchants.merchants.map((m) => m.display_name)].join(", ")}</p>
          </details>
          <div className="flex gap-2">
            <Button disabled={checking !== null} onClick={() => void applyCommunity(data)}>
              {t("community.apply")}
            </Button>
            <Button variant="ghost" disabled={checking !== null} onClick={() => setData(null)}>
              {t("community.later")}
            </Button>
          </div>
        </div>
      )}
    </SettingsGroup>
  );
}
