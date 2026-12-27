import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AmountInput } from "@/components/AmountInput";
import { FileDrop } from "@/components/FileDrop";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createAsset } from "@/db/repositories/assets";
import { saveImportFile, type ImportFileKey } from "@/db/repositories/importFiles";
import { useAssets } from "@/hooks/useAssets";
import { usePersons } from "@/hooks/usePersons";
import { shortProviderName, suggestAccountName } from "@/lib/accountNames";
import { formatDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { applyBrokerImport, depotSignature, suggestDepot } from "@/lib/import/autoImport";
import { parseRawGrid } from "@/lib/import/parseFile";
import { BrokerFileError, readBrokerFiles, type BrokerImport } from "@/lib/import/readBrokerFiles";
import { formatAmountInputOnBlur, formatEurSigned, formatShares, parseAmountToCents } from "@/lib/money";
import { refreshPrices } from "@/lib/quotes";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncActions } from "./useSync";

const NEW = "new";
const PREVIEW_ROWS = 5;

interface Props {
  /** In einer Anleitung schon gewählte Dateien */
  files?: File[];
  /** Name des Anbieters, wird zum Namen des neuen Depots */
  provider?: string;
  onShowGuides?: () => void;
  onClose: () => void;
  /** Herkunft im Verlauf, wenn die Datei aus dem Importordner stammt */
  fileKey?: ImportFileKey;
}

/** Liest Umsatzdateien von Brokern ein, bei Trade Republic Konto und Depot in einem Schritt. */
export function BrokerImportDialog({ files, provider, onShowGuides, onClose, fileKey }: Props) {
  const { t } = useTranslation(["sync", "app", "depot"]);
  const { reload } = useSyncActions();
  const { data: assets } = useAssets(true);
  const { data: persons } = usePersons();
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const [data, setData] = useState<BrokerImport | null>(null);
  const [chosen, setChosen] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ownDepotName, setDepotName] = useState<string | null>(null);
  const [ownCashName, setCashName] = useState<string | null>(null);
  const [depotChoice, setDepotChoice] = useState<string | null>(null);
  const [cashChoice, setCashChoice] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<Awaited<ReturnType<typeof suggestDepot>>>(null);
  const [balance, setBalance] = useState("");
  const [busy, setBusy] = useState(false);

  const accounts = useMemo(() => assets?.filter((a) => a.kind === "account" && !a.is_archived) ?? [], [assets]);
  const depots = accounts.filter((a) => a.account_type === "depot");
  const cashAccounts = accounts.filter((a) => a.account_type !== "depot");
  // Beim nächsten Import dasselbe Ziel vorschlagen wie beim ersten.
  const byName = (list: typeof accounts) =>
    provider ? list.find((a) => [provider, shortProviderName(provider)].some((n) => a.name.toLowerCase().startsWith(n.toLowerCase()))) : undefined;
  const depotId = depotChoice ?? String(depots.find((a) => a.id === suggested?.depotId)?.id ?? byName(depots)?.id ?? (!provider && depots.length === 1 ? depots[0].id : NEW));
  const cashId = cashChoice ?? String(cashAccounts.find((a) => a.id === suggested?.cashId)?.id ?? byName(cashAccounts)?.id ?? NEW);

  const names = assets?.map((a) => a.name) ?? [];
  // Trade Republic ist am Aufbau der Datei erkannt, auch ohne vorher gewählten Anbieter.
  const source = provider ?? (data?.cash.length ? "Trade Republic" : "");
  const depotName = ownDepotName ?? suggestAccountName(source, "depot", names);
  const cashName = ownCashName ?? suggestAccountName(source, "settlement", names);

  async function handleFiles(selected: File[]) {
    setError(null);
    setBusy(true);
    try {
      const result = await readBrokerFiles(selected);
      if (result.depot.length + result.cash.length === 0) setError(t("broker.problem.empty"));
      else {
        // Aus dem Importordner: Wohin gehört die Datei vermutlich?
        if (fileKey) setSuggested(await suggestDepot(result, (await parseRawGrid(selected[0])).grid));
        setData(result);
        setChosen(selected);
        if (result.cash.length > 0) setBalance(formatAmountInputOnBlur(String(result.cashTotalCents / 100).replace(".", ",")));
      }
    } catch (e) {
      if (e instanceof BrokerFileError) setError(t(`broker.problem.${e.problem}`, { file: e.filename }));
      else showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setBusy(false);
    }
  }

  const startedWith = useRef<File[] | null>(null);
  useEffect(() => {
    if (!files || startedWith.current === files) return;
    startedWith.current = files;
    void handleFiles(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  async function handleImport() {
    if (!data) return;
    setBusy(true);
    try {
      const ownerIds = persons?.[0] ? [persons[0].id] : [];
      const create = (accountName: string, type: "giro" | "depot") => createAsset({ name: accountName, kind: "account", account_type: type, is_settlement: type === "giro", owner_ids: ownerIds });
      const balanceCents = balance.trim() ? parseAmountToCents(balance) : null;
      const target = {
        cashId: data.cash.length === 0 ? null : cashId === NEW ? await create(cashName.trim(), "giro") : Number(cashId),
        depotId: data.depot.length === 0 ? null : depotId === NEW ? await create(depotName.trim(), "depot") : Number(depotId),
      };
      const { rowsNew: count, rowsKnown } = await applyBrokerImport(data, target, balanceCents);
      // Damit die nächste Datei dieser Art ihr Depot von selbst findet.
      for (const file of chosen) {
        const key = fileKey?.name === file.name ? fileKey : { folder: "manual" as const, name: file.name, size: file.size, modifiedMs: file.lastModified };
        await saveImportFile(key, {
          status: "imported", reason: null, kind: "depot", signature: depotSignature((await parseRawGrid(file)).grid),
          assetId: target.depotId ?? target.cashId, cashAssetId: target.cashId, rowsNew: count, rowsKnown,
        });
      }
      toast.success(count > 0 ? t("result.new", { count }) : t("result.nothingNew"));
      await reload();
      onClose();
      if ((await refreshPrices(true)).updated > 0) await reload();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-[600px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{provider ? t("broker.titleFor", { name: provider }) : t("broker.title")}</DialogTitle>
          <DialogDescription>{t(data ? "broker.check" : "broker.description")}</DialogDescription>
        </DialogHeader>

        {!data && (
          <div className="space-y-3">
            <FileDrop title={t("broker.choose")} hint={t("broker.chooseHint")} accept=".csv,.xlsx,.txt" multiple onFiles={(list) => void handleFiles(list)} />
            {busy && <Loader2 className="size-4 animate-spin text-subtle" />}
            {error && (
              <p role="alert" className="text-sm text-negative">
                {error}
              </p>
            )}
            {onShowGuides && (
              <button type="button" className="text-sm text-brand hover:underline" onClick={onShowGuides}>
                {t("broker.guides")}
              </button>
            )}
          </div>
        )}

        {data && (
          <div className="space-y-5">
            <div>
              <p className="mb-2 text-sm text-ink">
                {t("broker.found", {
                  count: data.depot.length,
                  from: data.firstDate ? formatDate(data.firstDate, dateFormat) : "–",
                  to: data.lastDate ? formatDate(data.lastDate, dateFormat) : "–",
                })}
                {data.cash.length > 0 && ` ${t("broker.foundCash", { count: data.cash.length })}`}
              </p>
              <table className="w-full text-sm">
                <tbody>
                  {data.depot.slice(-PREVIEW_ROWS).reverse().map((tx, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="num w-24 py-2 pr-3 text-subtle">{formatDate(tx.date, dateFormat)}</td>
                      <td className="max-w-0 truncate py-2 pr-3 text-ink">
                        {tx.name}
                        <span className="block truncate text-xs text-subtle">
                          {t(`depot:types.${tx.type}`)}
                          {tx.shares > 0 && ` · ${t("broker.shares", { shares: formatShares(tx.shares) })}`}
                        </span>
                      </td>
                      <td className="num w-28 py-2 text-right text-ink">{formatEurSigned(tx.amountCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {data.skipped.length > 0 && (
              <div className="rounded-control bg-warning/15 px-3 py-2 text-xs text-ink">
                <p className="font-medium">{t("broker.skipped")}</p>
                <ul className="mt-1 space-y-0.5">
                  {data.skipped.slice(0, 6).map((s, i) => (
                    <li key={i}>{t(`broker.reason.${s.reason}`, { label: s.label, count: s.count })}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {data.depot.length > 0 && <TargetSelect id="broker-depot" label={t("broker.depot")} value={depotId} onChange={setDepotChoice} accounts={depots} newLabel={t("broker.newDepot")} />}
              {data.depot.length > 0 && depotId === NEW && (
                <div className="space-y-1.5">
                  <Label htmlFor="broker-name">{t("broker.name")}</Label>
                  <Input id="broker-name" value={depotName} maxLength={60} onChange={(e) => setDepotName(e.target.value)} />
                </div>
              )}
              {data.cash.length > 0 && (
                <>
                  <TargetSelect id="broker-cash" label={t("broker.cashAccount")} value={cashId} onChange={setCashChoice} accounts={cashAccounts} newLabel={t("app:import.account.new")} />
                  {cashId === NEW && (
                    <div className="space-y-1.5">
                      <Label htmlFor="broker-cash-name">{t("broker.cashName")}</Label>
                      <Input id="broker-cash-name" value={cashName} maxLength={60} onChange={(e) => setCashName(e.target.value)} />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="broker-balance">{t("app:import.balance.label")}</Label>
                    <AmountInput id="broker-balance" value={balance} onChange={setBalance} />
                    <p className="text-xs text-subtle">{t("broker.balanceHint")}</p>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => setData(null)}>
                {t("app:import.file.otherFile")}
              </Button>
              <Button disabled={busy || (data.depot.length > 0 && depotId === NEW && !depotName.trim()) || (data.cash.length > 0 && cashId === NEW && !cashName.trim())} onClick={() => void handleImport()}>
                {busy && <Loader2 className="animate-spin" />}
                {t("app:import.preview.start", { count: data.depot.length + data.cash.length })}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TargetSelect(props: { id: string; label: string; value: string; onChange: (value: string) => void; accounts: { id: number; name: string }[]; newLabel: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NEW}>{props.newLabel}</SelectItem>
          {props.accounts.map((a) => (
            <SelectItem key={a.id} value={String(a.id)}>
              {a.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
