import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/PageHeader";
import { SettingsGroup, SettingsMore, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RemoveDialog } from "@/features/schutz/RemoveDialog";
import { SecuritySettings } from "@/features/schutz/SecuritySettings";
import { ConnectionSettings } from "@/features/sync/ConnectionSettings";
import { useNavigationStore, type SettingsTab } from "@/stores/navigationStore";
import { BackupSettings, StorageRow } from "./components/BackupSettings";
import { BankTemplateManager } from "./components/BankTemplateManager";
import { CustomFieldsManager } from "./components/CustomFieldsManager";
import { DynamicSettings } from "./components/DynamicSettings";
import { PersonsSettings } from "./components/PersonsSettings";
import { QuoteSettings } from "./components/QuoteSettings";
import { UpdateSettings } from "./components/UpdateSettings";

const TABS = ["allgemein", "haushalt", "banken", "sicherheit", "daten"] as const satisfies SettingsTab[];

export function ProfilPage() {
  const { t } = useTranslation(["profil", "schutz"]);
  const tab = useNavigationStore((s) => s.settingsTab);
  const setTab = useNavigationStore((s) => s.setSettingsTab);
  const [removing, setRemoving] = useState(false);

  return (
    <div className="mx-auto max-w-[760px] space-y-6 pb-12">
      <PageHeader title={t("title")} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as SettingsTab)}>
        <TabsList className="flex w-full justify-start overflow-x-auto [scrollbar-width:none]">
          {TABS.map((key) => (
            <TabsTrigger key={key} value={key} className="flex-1">
              {t(`tabs.${key}`)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="allgemein" className="mt-7">
          <DynamicSettings />
        </TabsContent>

        <TabsContent value="haushalt" className="mt-7">
          <PersonsSettings />
        </TabsContent>

        <TabsContent value="banken" className="mt-7 space-y-8">
          <ConnectionSettings />
          <QuoteSettings />
          <SettingsMore title={t("more")}>
            <SettingsGroup title={t("bankTemplates")} description={t("templates.description")}>
              <BankTemplateManager />
            </SettingsGroup>
            <SettingsGroup title={t("customFields")} description={t("customFieldsManager.hint")}>
              <CustomFieldsManager />
            </SettingsGroup>
          </SettingsMore>
        </TabsContent>

        <TabsContent value="sicherheit" className="mt-7">
          <SecuritySettings />
        </TabsContent>

        <TabsContent value="daten" className="mt-7 space-y-8">
          <BackupSettings />
          <UpdateSettings />
          <SettingsGroup title={t("danger.title")}>
            <StorageRow />
            <SettingsRow label={t("schutz:remove.title")} hint={t("danger.description")}>
              <Button variant="outline" className="text-negative" onClick={() => setRemoving(true)}>
                {t("danger.button")}
              </Button>
            </SettingsRow>
          </SettingsGroup>
        </TabsContent>
      </Tabs>
      {removing && <RemoveDialog onClose={() => setRemoving(false)} />}
    </div>
  );
}
