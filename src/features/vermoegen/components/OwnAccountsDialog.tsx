import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getDb } from "@/db/client";
import { updateAsset, type AssetWithOwners } from "@/db/repositories/assets";
import { useAssets } from "@/hooks/useAssets";
import { useRescan } from "@/hooks/useRescan";
import { formatDate } from "@/lib/dates";
import { showErrorToast } from "@/lib/errorToast";
import { formatEurSigned } from "@/lib/money";
import { dismissOwnAccount, listOwnAccountCandidates, type OwnAccountCandidate } from "@/lib/ownAccountDetection";
import { formatIban } from "@/lib/ownIban";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";

const SHOWN_BOOKINGS = 4;

/** „Gehört dieses Konto dir?“ Zeigt je Kontonummer die Buchungen dazu, damit die Antwort leichtfällt. */
export function OwnAccountsDialog() {
  const { t } = useTranslation("vermoegen");
  const queryClient = useQueryClient();
  const close = () => useUiStore.getState().setOwnAccountsOpen(false);
  const { data: candidates } = useQuery({ queryKey: ["own-account-candidates"], queryFn: async () => listOwnAccountCandidates(await getDb()) });
  const { data: assets } = useAssets(false);
  const withoutIban = (assets ?? []).filter((a) => a.kind === "account" && a.account_type !== "depot" && !a.iban && !a.account_identifier);

  async function settle(action: () => Promise<unknown>) {
    try {
      await action();
      await queryClient.invalidateQueries();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[85vh] max-w-[620px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("ownAccounts.title")}</DialogTitle>
          <DialogDescription>{t("ownAccounts.text")}</DialogDescription>
        </DialogHeader>
        {candidates?.length === 0 && <p className="py-4 text-sm text-subtle">{t("ownAccounts.done")}</p>}
        <ul className="space-y-4">
          {candidates?.map((candidate) => (
            <Candidate key={candidate.iban} candidate={candidate} accounts={withoutIban} settle={settle} onClose={close} />
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

interface CandidateProps {
  candidate: OwnAccountCandidate;
  accounts: AssetWithOwners[];
  settle: (action: () => Promise<unknown>) => Promise<void>;
  onClose: () => void;
}

function Candidate({ candidate, accounts, settle, onClose }: CandidateProps) {
  const { t } = useTranslation("vermoegen");
  const dateFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const navigate = useNavigationStore((s) => s.navigate);
  const openTransactions = useNavigationStore((s) => s.openTransactions);
  const { rescan } = useRescan();
  const [busy, setBusy] = useState(false);
  const { iban, name, bookings } = candidate;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    await settle(action);
    setBusy(false);
  }

  const assign = (asset: AssetWithOwners) =>
    run(async () => {
      await updateAsset(asset.id, { iban });
      await rescan(t("ownAccounts.assigned", { name: asset.name }));
    });

  return (
    <li className="rounded-card border border-border p-4">
      <p className="font-medium text-ink">{name}</p>
      <p className="num text-sm text-subtle">{formatIban(iban)}</p>
      <ul className="mt-3 divide-y divide-border/60 border-y border-border/60 text-sm">
        {bookings.slice(0, SHOWN_BOOKINGS).map((b) => (
          <li key={b.id} className="flex items-baseline gap-3 py-2">
            <span className="num w-[84px] shrink-0 text-subtle">{formatDate(b.booking_date, dateFormat)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ink" title={b.purpose ?? undefined}>{b.purpose || t("ownAccounts.noPurpose")}</span>
              <span className="block truncate text-xs text-subtle">{t(b.amount_cents < 0 ? "ownAccounts.from" : "ownAccounts.to", { account: b.account })}</span>
            </span>
            <span className="num shrink-0 text-ink">{formatEurSigned(b.amount_cents)}</span>
          </li>
        ))}
      </ul>
      {bookings.length > SHOWN_BOOKINGS && (
        <button
          type="button"
          className="mt-2 text-xs text-brand hover:underline"
          onClick={() => {
            onClose();
            openTransactions({ label: name, scope: { counterpartyIban: iban } });
          }}
        >
          {t("ownAccounts.showAll", { count: bookings.length })}
        </button>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {accounts.length > 0 && (
          <Select value="" disabled={busy} onValueChange={(id) => void assign(accounts.find((a) => a.id === Number(id))!)}>
            <SelectTrigger className="w-[200px]" aria-label={t("ownAccounts.existing")}>
              <SelectValue placeholder={t("ownAccounts.existing")} />
            </SelectTrigger>
            <SelectContent>
              {accounts.map((a) => (
                <SelectItem key={a.id} value={String(a.id)}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => {
            onClose();
            navigate("vermoegen");
            useUiStore.getState().requestOpenCreateAsset({ kind: "account", iban, ibanLocked: true });
          }}
        >
          {t("ownAccounts.create")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void run(async () => dismissOwnAccount(iban, await getDb()))}>
          {busy && <Loader2 className="animate-spin" />}
          {t("ownAccounts.notMine")}
        </Button>
      </div>
    </li>
  );
}
