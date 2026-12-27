import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingsGroup, SettingsRow } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getDb } from "@/db/client";
import { updateAsset, type AssetWithOwners } from "@/db/repositories/assets";
import { useAssets } from "@/hooks/useAssets";
import { useRescan } from "@/hooks/useRescan";
import { showErrorToast } from "@/lib/errorToast";
import { listOwnAccountCandidates } from "@/lib/ownAccountDetection";
import { cleanIban, formatIban, isValidIban } from "@/lib/ownIban";
import { useUiStore } from "@/stores/uiStore";

/** Woran Thesarium erkennt, dass Geld nur zwischen eigenen Konten wandert. */
export function TransferSettings() {
  const { t } = useTranslation("profil");
  const { rescan, busy } = useRescan();
  const openCandidates = useUiStore((s) => s.setOwnAccountsOpen);
  const { data: assets } = useAssets(false);
  const { data: candidates } = useQuery({ queryKey: ["own-account-candidates"], queryFn: async () => listOwnAccountCandidates(await getDb()) });
  const accounts = (assets ?? []).filter((a) => a.kind === "account" && a.account_type !== "depot");
  if (accounts.length === 0) return null;

  async function save(asset: AssetWithOwners, iban: string) {
    try {
      await updateAsset(asset.id, { iban });
      await rescan(t(iban ? "transfers.ibanSaved" : "transfers.ibanRemoved", { name: asset.name }));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <SettingsGroup title={t("transfers.title")} description={t("transfers.text")}>
      {!!candidates?.length && (
        <button type="button" className="flex w-full items-center gap-3 py-4 text-left text-sm text-ink" onClick={() => openCandidates(true)}>
          <span className="flex-1">{t("transfers.candidates", { count: candidates.length })}</span>
          <span className="flex items-center gap-1 text-brand">
            {t("transfers.show")}
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </span>
        </button>
      )}
      {accounts.map((asset) => (
        <SettingsRow key={asset.id} label={asset.name} htmlFor={`iban-${asset.id}`}>
          <IbanInput key={asset.iban ?? ""} id={`iban-${asset.id}`} value={asset.iban ?? ""} disabled={busy} onSave={(iban) => void save(asset, iban)} />
        </SettingsRow>
      ))}
      <SettingsRow label={t("transfers.rescan")} hint={t("transfers.rescanHint")}>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void rescan(t("transfers.rescanDone"))}>
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          {t("transfers.rescanButton")}
        </Button>
      </SettingsRow>
    </SettingsGroup>
  );
}

function IbanInput({ id, value, disabled, onSave }: { id: string; value: string; disabled: boolean; onSave: (iban: string) => void }) {
  const { t } = useTranslation("profil");
  const [text, setText] = useState(value ? formatIban(value) : "");
  const [wrong, setWrong] = useState(false);

  function finish() {
    const iban = cleanIban(text);
    if (iban === cleanIban(value)) return setWrong(false);
    if (iban && !isValidIban(iban)) return setWrong(true);
    setWrong(false);
    onSave(iban);
  }

  return (
    <div className="space-y-1">
      <Input
        id={id}
        value={text}
        disabled={disabled}
        placeholder={t("transfers.ibanPlaceholder")}
        aria-invalid={wrong}
        autoComplete="off"
        className="num w-[270px]"
        onChange={(e) => setText(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      {wrong && <p className="text-xs text-negative">{t("transfers.ibanWrong")}</p>}
    </div>
  );
}
