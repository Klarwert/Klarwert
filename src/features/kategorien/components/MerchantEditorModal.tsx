import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CategorySelect } from "@/components/CategorySelect";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  checkAliasCollisions,
  isRegexPatternSafe,
  listMerchantAliases,
  previewAliasMatches,
  saveMerchant,
  suggestCounterpartiesFor,
  type AliasDraft,
} from "@/db/repositories/merchants";
import { Switch } from "@/components/ui/switch";
import { createMerchantRule, deleteMerchantRule, listRulesForMerchant, updateMerchantRule, type RuleWithConditions } from "@/db/repositories/rules";
import type { Merchant } from "@/db/types";
import { RuleConditionGroupsEditor, cleanRuleGroups, newRuleCondition, ruleGroupsToDraft } from "@/features/kategorien/components/RuleConditionGroupsEditor";
import { useDebounced } from "@/hooks/useDebounced";
import { showErrorToast } from "@/lib/errorToast";
import { reapplyMerchant } from "@/lib/pipeline";

interface MerchantEditorModalProps {
  merchant: Merchant | null;
  onClose: () => void;
}

/** Lädt, was es zu dem Händler schon gibt, und zeigt dann das Formular. */
export function MerchantEditorModal({ merchant, onClose }: MerchantEditorModalProps) {
  const { data } = useQuery({
    queryKey: ["merchant-editor", merchant?.id ?? null],
    queryFn: async () => (merchant ? { aliases: await listMerchantAliases(merchant.id), rules: await listRulesForMerchant(merchant.id) } : { aliases: [], rules: [] }),
    gcTime: 0,
  });
  return data ? <Editor merchant={merchant} initialAliases={data.aliases} initialRules={data.rules} onClose={onClose} /> : null;
}

interface DraftRule {
  id: number | null;
  groups: ReturnType<typeof ruleGroupsToDraft>;
  category_id: number | null;
}

const TYPES = ["name_fuzzy", "name_exact", "regex"] as const;
const FIELDS = ["counterparty", "purpose", "any"] as const;
const EMPTY: AliasDraft = { match_type: "name_fuzzy", match_field: "counterparty", match_value: "" };

function Editor({ merchant, initialAliases, initialRules, onClose }: MerchantEditorModalProps & { initialAliases: AliasDraft[]; initialRules: RuleWithConditions[] }) {
  const { t } = useTranslation(["kategorien", "app"]);
  const queryClient = useQueryClient();
  const [name, setName] = useState(merchant?.display_name ?? "");
  const [categoryId, setCategoryId] = useState<number | null>(merchant?.default_category_id ?? null);
  const [aliases, setAliases] = useState<AliasDraft[]>(() => initialAliases.map(({ match_type, match_field, match_value }) => ({ match_type, match_field, match_value })));
  const [draft, setDraft] = useState<AliasDraft>(EMPTY);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [rules, setRules] = useState<DraftRule[]>(() => initialRules.map((rule) => ({ id: rule.id, groups: ruleGroupsToDraft(rule), category_id: rule.category_id })));
  const [active, setActive] = useState(merchant?.is_active !== 0);
  const [submitting, setSubmitting] = useState(false);

  const isUnsafe = draft.match_type === "regex" && draft.match_value.trim() !== "" && !isRegexPatternSafe(draft.match_value.trim());

  function addAlias(alias: AliasDraft): AliasDraft[] {
    const value = alias.match_value.trim();
    if (!value || isUnsafe || aliases.some((a) => a.match_type === alias.match_type && a.match_field === alias.match_field && a.match_value === value)) return aliases;
    const next = [...aliases, { ...alias, match_value: value }];
    setAliases(next);
    setDraft({ ...alias, match_value: "" });
    return next;
  }

  async function handleSave() {
    setSubmitting(true);
    try {
      // Auch was noch im Feld steht, soll nicht verloren gehen.
      const id = await saveMerchant(merchant?.id ?? null, { display_name: name.trim(), default_category_id: categoryId, aliases: addAlias(draft), active });
      for (const rule of initialRules) if (!rules.some((r) => r.id === rule.id)) await deleteMerchantRule(rule.id);
      for (const rule of rules) {
        const groups = cleanRuleGroups(rule.groups);
        if (groups.length === 0) continue;
        if (rule.id !== null) await updateMerchantRule(rule.id, { groups, category_id: rule.category_id });
        else await createMerchantRule(id, { groups, category_id: rule.category_id });
      }
      const { categorized } = await reapplyMerchant(id);
      await queryClient.invalidateQueries();
      toast.success(categorized > 0 ? t("merchants.savedWithBookings", { count: categorized }) : t("merchants.saved"));
      onClose();
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-[540px] flex-col">
        <DialogHeader>
          <DialogTitle>{merchant ? t("merchants.editTitle") : t("merchants.newTitle")}</DialogTitle>
          {merchant?.is_builtin === 1 && <DialogDescription>{t("merchants.curatedDesc")}</DialogDescription>}
        </DialogHeader>

        <div className="-mx-1 space-y-5 overflow-y-auto px-1 pb-1">
          <div className="space-y-1.5">
            <Label htmlFor="merchant-name">{t("merchants.displayName")}</Label>
            <Input
              id="merchant-name"
              autoFocus={!merchant}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void (merchant || !name.trim() ? undefined : suggestCounterpartiesFor(name.trim()).then(setSuggestions))}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t("merchants.defaultCategory")}</Label>
            <CategorySelect value={categoryId} onChange={setCategoryId} allowNone />
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="merchant-alias">{t("merchants.aliases")}</Label>
              <InfoTooltip text={t("merchants.aliasesInfo")} />
            </div>
            {aliases.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {aliases.map((alias, i) => (
                  <li key={i} className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-fill py-1 pl-2.5 pr-1.5 text-xs text-ink">
                    <span className="truncate">{alias.match_value}</span>
                    {(alias.match_type !== "name_fuzzy" || alias.match_field !== "counterparty") && (
                      <span className="shrink-0 text-subtle">
                        {alias.match_type === "iban" || alias.match_type === "account_identifier" ? "IBAN" : t(`merchants.matchMode.${alias.match_type}`)}
                        {alias.match_field !== "counterparty" && ` · ${t(`merchants.matchField.${alias.match_field}`)}`}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={t("merchants.removeAlias", { name: alias.match_value })}
                      onClick={() => setAliases(aliases.filter((_, j) => j !== i))}
                      className="shrink-0 rounded-full p-0.5 text-subtle hover:text-ink"
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {suggestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-subtle">
                {t("merchants.suggestedAliases")}
                {suggestions.map((text) => (
                  <button
                    key={text}
                    type="button"
                    onClick={() => {
                      addAlias({ ...EMPTY, match_value: text });
                      setSuggestions(suggestions.filter((s) => s !== text));
                    }}
                    className="rounded-full border border-border px-2.5 py-1 hover:bg-accent"
                  >
                    + {text}
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="merchant-alias"
                value={draft.match_value}
                placeholder={t("merchants.aliasPlaceholder")}
                onChange={(e) => setDraft({ ...draft, match_value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  addAlias(draft);
                }}
                className="min-w-[180px] flex-1"
              />
              <Select value={draft.match_type} onValueChange={(match_type) => setDraft({ ...draft, match_type: match_type as AliasDraft["match_type"] })}>
                <SelectTrigger className="w-[104px]" aria-label={t("merchants.matchMode.label")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`merchants.matchMode.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <InfoTooltip text={t("merchants.matchMode.info")} />
              <Select value={draft.match_field} onValueChange={(match_field) => setDraft({ ...draft, match_field: match_field as AliasDraft["match_field"] })}>
                <SelectTrigger className="w-[164px]" aria-label={t("merchants.matchField.label")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FIELDS.map((field) => (
                    <SelectItem key={field} value={field}>
                      {t(`merchants.matchField.${field}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {isUnsafe ? <p className="text-xs text-negative">{t("merchants.unsafePattern")}</p> : <AliasPreview draft={draft} merchantId={merchant?.id} />}
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Label>{t("merchants.furtherRules")}</Label>
              <InfoTooltip text={t("merchants.furtherRulesDesc")} />
            </div>
            {rules.map((rule, i) => {
              const update = (patch: Partial<DraftRule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
              return (
                <div key={rule.id ?? `neu-${i}`} className="space-y-3 rounded-control border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <CategorySelect value={rule.category_id} onChange={(category_id) => update({ category_id })} allowNone />
                    <Button variant="ghost" size="icon" onClick={() => setRules(rules.filter((_, j) => j !== i))} aria-label={t("rules.delete")}>
                      <Trash2 className="size-4 text-subtle" />
                    </Button>
                  </div>
                  <RuleConditionGroupsEditor groups={rule.groups} onChange={(groups) => update({ groups })} />
                </div>
              );
            })}
            <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setRules([...rules, { id: null, groups: [[newRuleCondition()]], category_id: categoryId }])}>
              <Plus className="size-4" />
              {t("merchants.addRule")}
            </Button>
          </div>

          {merchant && (
            <label className="flex items-center justify-between gap-4 border-t border-border pt-4 text-sm text-ink">
              {t("merchants.recognise")}
              <Switch checked={active} onCheckedChange={setActive} />
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("app:common.cancel")}
          </Button>
          <Button onClick={() => void handleSave()} disabled={submitting || !name.trim() || isUnsafe}>
            {t("app:common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Zeigt beim Tippen, welche Buchungen die Schreibweise trifft und ob sie schon zu einem anderen Händler gehört. */
function AliasPreview({ draft, merchantId }: { draft: AliasDraft; merchantId?: number }) {
  const { t } = useTranslation("kategorien");
  const alias = useDebounced(draft, 300);
  const value = alias.match_value.trim();
  const { data } = useQuery({
    queryKey: ["merchant-aliases", "preview", alias, merchantId],
    queryFn: async () => ({ preview: await previewAliasMatches(alias), taken: await checkAliasCollisions(value, alias.match_field, merchantId) }),
    enabled: value.length > 1,
    gcTime: 0,
  });
  if (!data || value.length < 2) return null;
  const { preview, taken } = data;
  return (
    <div className="space-y-1 rounded-control bg-fill px-3 py-2 text-xs text-subtle">
      <p className="text-ink">{t("merchants.matchCount", { count: preview.count })}</p>
      {preview.examples.map((example) => (
        <p key={example.text} className="flex justify-between gap-3">
          <span className="truncate">{example.text}</span>
          <span className="num shrink-0">{example.count}</span>
        </p>
      ))}
      {taken.length > 0 && <p className="text-ink">{t("merchants.collisionWarning", { merchants: taken.map((m) => m.merchantName).join(", ") })}</p>}
    </div>
  );
}
