import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listMerchants } from "@/db/repositories/merchants";
import type { Merchant } from "@/db/types";
import { showErrorToast } from "@/lib/errorToast";
import { mergeByHand, mergeDirection } from "@/lib/merchantDuplicates";

const MAX_HITS = 5;

/** Von Hand mit einem anderen Händler zusammenführen, wenn Thesarium die Dublette nicht selbst erkennt. */
export function MergeMerchant({ merchant, onMerged }: { merchant: Merchant; onMerged: () => void }) {
  const { t } = useTranslation("kategorien");
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [other, setOther] = useState<Merchant | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: merchants = [] } = useQuery({ queryKey: ["merchants", "active"], queryFn: listMerchants });

  const search = query.trim().toLowerCase();
  const hits = search.length < 2 ? [] : merchants.filter((m) => m.id !== merchant.id && m.display_name.toLowerCase().includes(search)).sort((a, b) => a.display_name.length - b.display_name.length).slice(0, MAX_HITS);
  const direction = other && mergeDirection(merchant, other);

  async function merge() {
    if (!direction) return;
    setBusy(true);
    try {
      await mergeByHand(direction.source.id, direction.target.id);
      await queryClient.invalidateQueries();
      toast.success(t("merchants.duplicates.merged", { name: direction.target.display_name }));
      onMerged();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 border-t border-border pt-4">
      <Label htmlFor="merchant-merge">{t("merchants.duplicates.byHand")}</Label>
      {direction ? (
        <div className="space-y-2 rounded-control bg-fill px-3 py-2.5 text-sm text-ink">
          <p>{t("merchants.duplicates.confirm", { source: direction.source.display_name, target: direction.target.display_name })}</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void merge()}>
              {t("merchants.duplicates.merge")}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOther(null)}>
              {t("merchants.duplicates.other")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
            <Input id="merchant-merge" className="pl-9" value={query} placeholder={t("merchants.search")} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {search.length >= 2 && (
            <div className="overflow-hidden rounded-control border border-border text-sm">
              {hits.map((m) => (
                <button key={m.id} type="button" onClick={() => setOther(m)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-ink hover:bg-fill focus-visible:bg-fill focus-visible:outline-none">
                  <span className="truncate">{m.display_name}</span>
                  {m.is_builtin === 0 && <span className="shrink-0 text-xs text-brand">{t("merchants.origin.own")}</span>}
                </button>
              ))}
              {hits.length === 0 && <p className="px-3 py-2 text-xs text-subtle">{t("merchants.duplicates.noHit")}</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
