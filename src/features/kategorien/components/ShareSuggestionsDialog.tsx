import { useEffect, useMemo, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  applyMerchantDataRelease,
  listAllMerchants,
  listMerchantAliases,
  parseMerchantDataRelease,
  type MerchantDataRelease,
} from "@/db/repositories/merchants";
import { translateCategoryName, useCategories } from "@/hooks/useCategories";
import { buildSuggestionFile, buildSuggestionIssue, merchantFileUrl, shareableAliases, type SuggestedMerchant } from "@/lib/communitySuggestion";
import { showErrorToast } from "@/lib/errorToast";

/** Fester Verweis, damit die Auswahl nicht bei jedem Zeichnen neu berechnet wird. */
const NONE: never[] = [];

interface Row {
  key: string;
  name: string;
  category: string;
  aliases: string;
}

/** Eigene Händler für alle vorschlagen: ein Knopf, vorher ist jedes Wort zu sehen, das geteilt wird. */
export function ShareSuggestionsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["kategorien", "app", "feedback"]);
  const queryClient = useQueryClient();
  const { data: categories = NONE } = useCategories();
  const { data: merchants = NONE } = useQuery({ queryKey: ["merchants", "all"], queryFn: listAllMerchants });
  const { data: aliases } = useQuery({ queryKey: ["merchant-aliases"], queryFn: () => listMerchantAliases() });
  const ownMerchants = useMemo(() => merchants.filter((m) => m.is_builtin === 0 || m.is_modified === 1), [merchants]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [release, setRelease] = useState<MerchantDataRelease | null>(null);

  const suggestions = useMemo<SuggestedMerchant[]>(
    () =>
      ownMerchants.flatMap((m) => {
        const category = categories.find((c) => c.id === m.default_category_id);
        if (!category) return [];
        return {
          canonicalName: m.canonical_name,
          displayName: m.display_name,
          categoryName: translateCategoryName(category),
          categoryTemplateKey: category.template_key ?? null,
          aliases: shareableAliases((aliases ?? []).filter((a) => a.merchant_id === m.id)),
        };
      }),
    [ownMerchants, categories, aliases],
  );

  useEffect(() => {
    // Selbst angelegte Händler können Privatpersonen sein (Vermieter, Tagesmutter): nur Korrekturen
    // an mitgelieferten Händlern sind vorausgewählt.
    setSelected(new Set(ownMerchants.filter((m) => m.is_builtin === 1).map((m) => m.canonical_name)));
  }, [ownMerchants]);

  const rows: Row[] = release
    ? release.merchants.map((m) => ({
        key: m.canonical_name,
        name: m.display_name,
        category: categoryLabel(m.default_category_template_key),
        aliases: m.aliases.map((a) => a.value).join(", "),
      }))
    : suggestions.map((m) => ({
        key: m.canonicalName,
        name: m.displayName,
        category: m.categoryName,
        aliases: m.aliases.map((a) => a.match_value).join(", "),
      }));
  const chosenCount = rows.filter((r) => selected.has(r.key)).length;
  const allSelected = rows.length > 0 && chosenCount === rows.length;

  function categoryLabel(templateKey: string | null): string {
    const category = categories.find((c) => c.template_key === templateKey);
    return templateKey && category ? translateCategoryName(category) : t("merchants.noCategory");
  }

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  async function saveFile(chosen: SuggestedMerchant[]): Promise<boolean> {
    const path = await save({
      title: t("merchants.share.title"),
      defaultPath: "thesarium-haendler-vorschlaege.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!path) return false;
    await writeTextFile(path, JSON.stringify(buildSuggestionFile(chosen), null, 2));
    toast.success(t("merchants.share.saved"));
    return true;
  }

  async function run(action: () => Promise<boolean>) {
    try {
      if (await action()) onClose();
    } catch (e) {
      showErrorToast(t("merchants.share.error", { error: String(e) }));
    }
  }

  const chosen = () => suggestions.filter((m) => selected.has(m.canonicalName));

  const handleSuggest = () =>
    run(async () => {
      const { url, needsFile } = buildSuggestionIssue(chosen());
      if (needsFile && !(await saveFile(chosen()))) return false;
      await openUrl(url);
      return true;
    });

  // Ein einzelner neuer Händler lässt sich auch selbst als Datei eintragen.
  const single = chosen().length === 1 ? chosen()[0] : null;
  const isNew = single !== null && ownMerchants.some((m) => m.canonical_name === single.canonicalName && m.is_builtin === 0);
  const fileUrl = single && isNew ? merchantFileUrl(single) : null;

  const handleOpenFile = () =>
    run(async () => {
      const path = await open({ title: t("merchants.share.importFile"), multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (!path || Array.isArray(path)) return false;
      const parsed = parseMerchantDataRelease(JSON.parse(await readTextFile(path)));
      setRelease(parsed);
      setSelected(new Set(parsed.merchants.map((m) => m.canonical_name)));
      return false;
    });

  const handleApply = () =>
    run(async () => {
      if (!release) return false;
      const merchants = release.merchants.filter((m) => selected.has(m.canonical_name));
      await applyMerchantDataRelease({ ...release, app_list: undefined, merchants }, { replaceOwn: true });
      toast.success(t("merchants.share.applied", { count: merchants.length }));
      void queryClient.invalidateQueries({ queryKey: ["merchants"] });
      void queryClient.invalidateQueries({ queryKey: ["merchant-aliases"] });
      return true;
    });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{release ? t("merchants.share.importTitle") : t("merchants.share.title")}</DialogTitle>
          <DialogDescription>{release ? t("merchants.share.importDesc") : t("merchants.share.desc")}</DialogDescription>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="rounded-control bg-fill p-4 text-sm text-subtle">{t("merchants.share.noOwn")}</p>
        ) : (
          <>
            <label className="flex items-center gap-3 px-3 text-sm text-subtle">
              <Checkbox checked={allSelected} onCheckedChange={() => setSelected(new Set(allSelected ? [] : rows.map((r) => r.key)))} />
              {t("merchants.share.selectedOf", { selected: chosenCount, total: rows.length })}
            </label>
            <div className="max-h-[320px] divide-y divide-border/60 overflow-y-auto rounded-control border border-border">
              {rows.map((row) => (
                <label key={row.key} className="flex items-start gap-3 px-3 py-2 text-sm">
                  <Checkbox className="mt-0.5" checked={selected.has(row.key)} onCheckedChange={() => toggle(row.key)} />
                  <span className="min-w-0">
                    <span className="text-ink">{row.name}</span>
                    <span className="text-subtle"> → {row.category}</span>
                    {row.aliases && <span className="block break-words text-xs text-subtle">{row.aliases}</span>}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}

        {!release && rows.length > 0 && <p className="text-xs text-subtle">{t("feedback:public")}</p>}

        <DialogFooter className="items-center sm:justify-between">
          {release ? (
            <>
              <Button variant="ghost" onClick={() => setRelease(null)}>
                {t("merchants.share.back")}
              </Button>
              <Button onClick={() => void handleApply()} disabled={chosenCount === 0}>
                {t("merchants.share.applySelected")}
              </Button>
            </>
          ) : (
            <>
              <div className="flex gap-4 text-sm text-brand">
                <button type="button" className="text-left hover:underline disabled:opacity-50" disabled={chosenCount === 0} onClick={() => void run(() => saveFile(chosen()))}>
                  {t("merchants.share.downloadFile")}
                </button>
                <button type="button" className="text-left hover:underline" onClick={() => void handleOpenFile()}>
                  {t("merchants.share.importFile")}
                </button>
                {fileUrl && (
                  <button type="button" className="text-left hover:underline" onClick={() => void run(() => openUrl(fileUrl).then(() => true))}>
                    {t("feedback:asChange")}
                  </button>
                )}
              </div>
              <Button onClick={() => void handleSuggest()} disabled={chosenCount === 0}>
                {t("merchants.share.suggest")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
