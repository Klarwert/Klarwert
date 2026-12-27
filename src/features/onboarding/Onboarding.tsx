import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";
import { ThesariumLogo } from "@/components/ThesariumMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runInTransaction } from "@/db/client";
import { createPerson } from "@/db/repositories/persons";
import { setSetting } from "@/db/repositories/settings";
import { AutoBackupsDialog } from "@/features/schutz/AutoBackupsDialog";
import { showErrorToast } from "@/lib/errorToast";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";

const CURRENCIES = ["EUR", "USD", "CHF", "GBP"];

/** Ein einziger Schritt: Name eingeben, dann direkt zum ersten Konto. Alles andere geht später. */
export function Onboarding() {
  const { t } = useTranslation("onboarding");
  const [name, setName] = useState("");
  const [extraNames, setExtraNames] = useState<string[]>([]);
  const [currency, setCurrency] = useState("EUR");
  const [submitting, setSubmitting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const setCurrencySetting = useSettingsStore((s) => s.setCurrency);
  const completeOnboarding = useSettingsStore((s) => s.completeOnboarding);
  const navigate = useNavigationStore((s) => s.navigate);
  const openAddAccount = useUiStore((s) => s.openAddAccount);

  async function run(action: () => Promise<void>) {
    setSubmitting(true);
    try {
      await action();
      await completeOnboarding();
    } catch (e) {
      showErrorToast(t("error", { error: String(e) }));
    } finally {
      setSubmitting(false);
    }
  }

  const handleStart = () =>
    run(async () => {
      await setCurrencySetting(currency);
      await runInTransaction(async () => {
        await createPerson({ name: name.trim() || t("defaultName") });
        for (const extra of extraNames) if (extra.trim()) await createPerson({ name: extra.trim() });
      });
      navigate("vermoegen");
      openAddAccount();
    });

  const handleDemo = () =>
    void run(async () => {
      await (await import("@/db/demoData")).seedDemoData();
      await setSetting("demo_data", "1");
    });

  return (
    <div className="flex h-screen overflow-y-auto bg-canvas p-6 text-ink">
      <div className="card m-auto w-full max-w-[440px] p-8">
        <ThesariumLogo className="mb-6 w-40" />
        <h1 className="page-title">{t("title")}</h1>
        <p className="mt-2 text-sm text-subtle">{t("description")}</p>

        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void handleStart();
          }}
        >
          <div className="grid grid-cols-[1fr_96px] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="primary-name">{t("yourName")}</Label>
              <Input id="primary-name" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="currency">{t("currency")}</Label>
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger id="currency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <p className="-mt-1 text-xs text-subtle">{t("nameHint")}</p>

          {extraNames.map((extra, i) => (
            <div className="flex items-center gap-2" key={i}>
              <Input
                value={extra}
                maxLength={60}
                aria-label={t("additionalPerson")}
                placeholder={t("additionalPerson")}
                onChange={(e) => setExtraNames(extraNames.map((n, idx) => (idx === i ? e.target.value : n)))}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("removeAdditionalPerson")}
                onClick={() => setExtraNames(extraNames.filter((_, idx) => idx !== i))}
              >
                <X className="size-4" />
              </Button>
            </div>
          ))}
          <Button type="button" variant="ghost" size="sm" className="-ml-3" onClick={() => setExtraNames([...extraNames, ""])}>
            <Plus />
            {t("addPerson")}
          </Button>

          <Button type="submit" className="w-full" disabled={submitting}>
            {t("start")}
          </Button>
          <button type="button" className="w-full text-center text-sm text-brand hover:underline" onClick={() => setRestoring(true)}>
            {t("restore")}
          </button>
        </form>

        <div className="mt-4 border-t border-border pt-4 text-center">
          <Button variant="outline" className="w-full" disabled={submitting} onClick={handleDemo}>
            {t("exploreDemo")}
          </Button>
          <p className="mt-2 text-xs text-subtle">{t("exploreDemoHint")}</p>
        </div>
      </div>
      {restoring && <AutoBackupsDialog onClose={() => setRestoring(false)} />}
    </div>
  );
}
