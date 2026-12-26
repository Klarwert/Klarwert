import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { BookingPicker } from "@/components/BookingPicker";
import { CategorySelect } from "@/components/CategorySelect";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  checkAliasCollisions,
  getMerchant,
  isRegexPatternSafe,
  listMerchantAliases,
  previewAliasMatches,
  saveMerchant,
  suggestCounterpartiesFor,
  type AliasDraft,
} from "@/db/repositories/merchants";
import { createMerchantRule, deleteMerchantRule, listRulesForMerchant, updateMerchantRule, type RuleWithConditions } from "@/db/repositories/rules";
import type { TransactionWithTags } from "@/db/repositories/transactions";
import type { Merchant } from "@/db/types";
import { MergeMerchant } from "@/features/kategorien/components/MergeMerchant";
import { RuleConditionGroupsEditor, cleanRuleGroups, newRuleCondition, ruleGroupsToDraft } from "@/features/kategorien/components/RuleConditionGroupsEditor";
import { useDebounced } from "@/hooks/useDebounced";
import { showErrorToast } from "@/lib/errorToast";
import { isPaymentProvider, matchesAny, preparePattern, suggestMerchantName, type PayeeText } from "@/lib/merchant-match";
import { findBuiltinByName } from "@/lib/merchantDuplicates";
import { reapplyMerchant } from "@/lib/pipeline";
import { cn } from "@/lib/utils";

interface MerchantEditorModalProps {
  /** null = neu anlegen */
  merchantId: number | null;
  /** Buchung, aus der ein neuer Händler entstehen soll */
  from?: PayeeText;
  defaultCategoryId?: number | null;
  onClose: () => void;
}

/** Lädt, was es zu dem Händler schon gibt, und zeigt dann das Formular. */
export function MerchantEditorModal({ merchantId, ...props }: MerchantEditorModalProps) {
  const [id, setId] = useState(merchantId);
  const { data } = useQuery({
    queryKey: ["merchant-editor", id],
    queryFn: async () => {
      const merchant = id === null ? null : await getMerchant(id);
      return merchant ? { merchant, aliases: await listMerchantAliases(merchant.id), rules: await listRulesForMerchant(merchant.id) } : { merchant: null, aliases: [], rules: [] };
    },
    gcTime: 0,
  });
  return data ? <Editor key={id} merchant={data.merchant} initialAliases={data.aliases} initialRules={data.rules} onOpenOther={setId} {...props} /> : null;
}

interface DraftRule {
  id: number | null;
  groups: ReturnType<typeof ruleGroupsToDraft>;
  category_id: number | null;
}

interface EditorProps extends Omit<MerchantEditorModalProps, "merchantId"> {
  merchant: Merchant | null;
  initialAliases: AliasDraft[];
  initialRules: RuleWithConditions[];
  onOpenOther: (id: number) => void;
}

const TYPES = ["name_fuzzy", "name_exact", "regex"] as const;
const FIELDS = ["counterparty", "purpose", "any"] as const;
const EMPTY: AliasDraft = { match_type: "name_fuzzy", match_field: "counterparty", match_value: "" };

const sameAlias = (a: AliasDraft, b: AliasDraft) => a.match_type === b.match_type && a.match_field === b.match_field && a.match_value.toLowerCase() === b.match_value.toLowerCase();
const isUsable = (alias: AliasDraft) => alias.match_value.trim().length > 1 && (alias.match_type !== "regex" || isRegexPatternSafe(alias.match_value.trim()));

function Editor({ merchant, initialAliases, initialRules, from, defaultCategoryId, onOpenOther, onClose }: EditorProps) {
  const { t } = useTranslation(["kategorien", "app"]);
  const queryClient = useQueryClient();
  const suggestedName = from && !merchant ? suggestMerchantName(from) : "";
  const [name, setName] = useState(merchant?.display_name ?? suggestedName);
  const [categoryId, setCategoryId] = useState<number | null>(merchant ? merchant.default_category_id : (defaultCategoryId ?? null));
  const [aliases, setAliases] = useState<AliasDraft[]>(() =>
    suggestedName ? [{ ...EMPTY, match_value: suggestedName }] : initialAliases.map(({ match_type, match_field, match_value }) => ({ match_type, match_field, match_value })),
  );
  /** Neu eingetippt: Der Name selbst ist die erste Schreibweise. */
  const [nameCounts, setNameCounts] = useState(!merchant && !suggestedName);
  const [draft, setDraft] = useState<AliasDraft>(EMPTY);
  const [rules, setRules] = useState<DraftRule[]>(() => initialRules.map((rule) => ({ id: rule.id, groups: ruleGroupsToDraft(rule), category_id: rule.category_id })));
  const [active, setActive] = useState(merchant?.is_active !== 0);
  const [submitting, setSubmitting] = useState(false);
  /** Bezahldienst, bei dem die gewählte Buchung keinen Laden nennt */
  const [onlyProvider, setOnlyProvider] = useState<string | null>(null);

  const isUnsafe = draft.match_type === "regex" && draft.match_value.trim() !== "" && !isRegexPatternSafe(draft.match_value.trim());
  const nameAlias: AliasDraft = { ...EMPTY, match_value: name.trim() };
  const allAliases = nameCounts && name.trim() ? [nameAlias, ...aliases.filter((alias) => !sameAlias(alias, nameAlias))] : aliases;

  function withAlias(alias: AliasDraft): AliasDraft[] {
    const added = { ...alias, match_value: alias.match_value.trim() };
    return !isUsable(added) || allAliases.some((a) => sameAlias(a, added)) ? allAliases : [...allAliases, added];
  }

  function addAlias(alias: AliasDraft) {
    if (!isUsable(alias)) return;
    setAliases([...aliases, ...withAlias(alias).slice(allAliases.length)]);
    setDraft({ ...draft, match_value: "" });
  }

  /** Name, Schreibweise und Kategorie einer Buchung. Was schon ausgefüllt ist, bleibt. */
  function takeFrom(booking: TransactionWithTags) {
    const shop = suggestMerchantName(booking);
    const unknown = isPaymentProvider(shop);
    setOnlyProvider(unknown ? shop : null);
    if (unknown) return;
    if (!name.trim()) setName(shop);
    addAlias({ ...EMPTY, match_value: shop });
    setCategoryId((current) => current ?? booking.category_id);
  }

  async function handleSave() {
    setSubmitting(true);
    try {
      // Auch was noch im Feld steht, soll nicht verloren gehen.
      const id = await saveMerchant(merchant?.id ?? null, { display_name: name.trim(), default_category_id: categoryId, aliases: withAlias(draft), active });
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

  const bookingPicker = (
    <div className="space-y-1.5">
      <BookingPicker
        label={t(merchant ? "merchants.fromBooking.add" : "merchants.fromBooking.label")}
        placeholder={t("merchants.fromBooking.placeholder")}
        none={t("merchants.fromBooking.none")}
        filter={{ transfer: "without", depot: "without" }}
        onPick={takeFrom}
      />
      {onlyProvider && <p className="text-xs text-warning">{t("merchants.fromBooking.onlyProvider", { name: onlyProvider })}</p>}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-[540px] flex-col">
        <DialogHeader>
          <DialogTitle>{merchant ? merchant.display_name : t("merchants.newTitle")}</DialogTitle>
          <DialogDescription>{t(merchant?.is_builtin === 1 ? "merchants.curatedDesc" : "merchants.newDesc")}</DialogDescription>
        </DialogHeader>

        <div className="-mx-1 space-y-5 overflow-y-auto px-1 pb-1">
          {!merchant && !from && bookingPicker}
          <div className="space-y-1.5">
            <Label htmlFor="merchant-name">{t("merchants.displayName")}</Label>
            <Input id="merchant-name" autoFocus={!merchant} value={name} placeholder={t("merchants.namePlaceholder")} onChange={(e) => setName(e.target.value)} />
            {!merchant && <AlreadyKnown name={name} onOpen={onOpenOther} />}
          </div>

          <div className="space-y-1.5">
            <Label>{t("merchants.defaultCategory")}</Label>
            <CategorySelect value={categoryId} onChange={setCategoryId} allowNone={merchant !== null} />
          </div>

          {merchant && bookingPicker}

          <Matches aliases={allAliases} similarTo={merchant ? "" : name} onAdd={(match_value) => addAlias({ ...EMPTY, match_value })} />

          <Collapsible>
            <CollapsibleTrigger className="group flex items-center gap-1.5 text-sm text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
              {t("merchants.moreSettings")}
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-5 pt-4">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor="merchant-alias">{t("merchants.aliases")}</Label>
                  <InfoTooltip text={t("merchants.aliasesInfo")} />
                </div>
                {allAliases.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {allAliases.map((alias, i) => (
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
                          onClick={() => {
                            if (alias === nameAlias) setNameCounts(false);
                            else setAliases(aliases.filter((a) => a !== alias));
                          }}
                          className="shrink-0 rounded-full p-0.5 text-subtle hover:text-ink"
                        >
                          <X className="size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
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
                {isUnsafe ? <p className="text-xs text-negative">{t("merchants.unsafePattern")}</p> : <DraftPreview draft={draft} merchantId={merchant?.id} />}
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

              {merchant && <MergeMerchant merchant={merchant} onMerged={onClose} />}

              {merchant && (
                <label className="flex items-center justify-between gap-4 border-t border-border pt-4 text-sm text-ink">
                  {t("merchants.recognise")}
                  <Switch checked={active} onCheckedChange={setActive} />
                </label>
              )}
            </CollapsibleContent>
          </Collapsible>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("app:common.cancel")}
          </Button>
          <Button onClick={() => void handleSave()} disabled={submitting || !name.trim() || isUnsafe || (!merchant && categoryId === null && rules.length === 0)}>
            {t("app:common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Diesen Händler gibt es schon. Dann ist Bearbeiten meist das Richtige. */
function AlreadyKnown({ name, onOpen }: { name: string; onOpen: (id: number) => void }) {
  const { t } = useTranslation("kategorien");
  const value = useDebounced(name.trim(), 300);
  const { data: known } = useQuery({
    queryKey: ["merchant-aliases", "known", value],
    queryFn: async () => {
      const [same] = await checkAliasCollisions(value, "counterparty");
      if (same) return same;
      const builtin = await findBuiltinByName(value);
      return builtin && { merchantId: builtin.id, merchantName: builtin.display_name };
    },
    enabled: value.length > 1,
    gcTime: 0,
  });
  if (!known || value.length < 2) return null;
  return (
    <p className="text-xs text-subtle">
      {t("merchants.alreadyKnown", { name: known.merchantName })}{" "}
      <button type="button" onClick={() => onOpen(known.merchantId)} className="text-brand hover:underline">
        {t("merchants.openKnown")}
      </button>
    </p>
  );
}

/** Zeigt beim Tippen, welche eigenen Buchungen dazugehören, und bietet ähnliche Namen zum Dazunehmen an. */
function Matches({ aliases, similarTo, onAdd }: { aliases: AliasDraft[]; similarTo: string; onAdd: (text: string) => void }) {
  const { t } = useTranslation("kategorien");
  const usable = useDebounced(JSON.stringify(aliases.filter(isUsable)), 300);
  const name = useDebounced(similarTo.trim(), 300);
  const { data } = useQuery({
    queryKey: ["merchant-aliases", "matches", usable, name],
    queryFn: async () => {
      const wanted = JSON.parse(usable) as AliasDraft[];
      const patterns = wanted.map(preparePattern);
      const similar = name.length > 2 ? await suggestCounterpartiesFor(name) : [];
      return { preview: await previewAliasMatches(wanted), similar: similar.filter((counterparty) => !matchesAny(patterns, { counterparty })).slice(0, 4) };
    },
    placeholderData: (previous) => previous,
    gcTime: 0,
  });
  if (!data || aliases.length === 0) return null;
  const { preview, similar } = data;
  const hidden = preview.count - preview.examples.reduce((sum, e) => sum + e.count, 0);
  return (
    <div className="space-y-2 rounded-card bg-fill/60 px-4 py-3 text-sm">
      <p className="font-medium text-ink">{t("merchants.matchCount", { count: preview.count })}</p>
      {preview.count > 0 ? (
        <Examples examples={preview.examples} />
      ) : (
        <p className="text-xs text-subtle">{t("merchants.noMatchHint")}</p>
      )}
      {hidden > 0 && <p className="text-xs text-subtle">{t("merchants.moreMatches", { count: hidden })}</p>}
      {similar.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-subtle">
          {t("merchants.suggestedAliases")}
          {similar.map((text) => (
            <button key={text} type="button" onClick={() => onAdd(text)} className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-ink hover:bg-accent">
              <Plus className="size-3" />
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Examples({ examples }: { examples: { text: string; count: number }[] }) {
  return (
    <ul className="space-y-1 text-xs text-subtle">
      {examples.map((example) => (
        <li key={example.text} className="flex justify-between gap-3">
          <span className="truncate">{example.text}</span>
          <span className={cn("num shrink-0", example.count === 1 && "opacity-60")}>{example.count}×</span>
        </li>
      ))}
    </ul>
  );
}

/** Für die einzelne Schreibweise im Feld: was sie trifft und ob sie schon zu einem anderen Händler gehört. */
function DraftPreview({ draft, merchantId }: { draft: AliasDraft; merchantId?: number }) {
  const { t } = useTranslation("kategorien");
  const alias = useDebounced(draft, 300);
  const value = alias.match_value.trim();
  const { data } = useQuery({
    queryKey: ["merchant-aliases", "preview", alias, merchantId],
    queryFn: async () => ({ preview: await previewAliasMatches([alias]), taken: await checkAliasCollisions(value, alias.match_field, merchantId) }),
    enabled: isUsable(alias),
    gcTime: 0,
  });
  if (!data || !isUsable(alias)) return null;
  const { preview, taken } = data;
  return (
    <div className="space-y-1 rounded-control bg-fill px-3 py-2 text-xs text-subtle">
      <p className="text-ink">{t("merchants.matchCount", { count: preview.count })}</p>
      <Examples examples={preview.examples} />
      {taken.length > 0 && <p className="text-ink">{t("merchants.collisionWarning", { merchants: taken.map((m) => m.merchantName).join(", ") })}</p>}
    </div>
  );
}
