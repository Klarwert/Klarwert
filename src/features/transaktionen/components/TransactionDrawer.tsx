import { useEffect, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Lock, Trash2, Plus, ChevronDown, FileSignature, Store } from "lucide-react";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Segmented } from "@/components/ui/segmented";
import { CategorySelect } from "@/components/CategorySelect";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/AmountInput";
import { DateInput } from "@/components/DateInput";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTranslation } from "react-i18next";
import { MerchantEditorModal } from "@/features/kategorien/components/MerchantEditorModal";
import { RuleEditorModal } from "@/features/kategorien/components/RuleEditorModal";
import { useTags } from "@/hooks/useTags";
import { useSparzwecke } from "@/hooks/useSparzwecke";
import { createTag } from "@/db/repositories/tags";
import {
  deleteManualTransaction,
  setTransactionTags,
  updateTransaction,
  type TransactionWithTags,
} from "@/db/repositories/transactions";
import { formatEur, parseAmountToCents, useCurrencySymbol } from "@/lib/money";
import { todayIso, formatDate } from "@/lib/dates";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { listCollections, addTransactionsToCollection, removeTransactionFromCollection, getTransactionCollectionIds } from "@/db/repositories/collections";
import { useNavigationStore } from "@/stores/navigationStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";
import { useCustomFields } from "@/hooks/useCustomFields";
import { useTransactionCustomValues } from "@/hooks/useTransactionCustomValues";
import { setCustomValue } from "@/db/repositories/customFields";
import { cn } from "@/lib/utils";
import { canLearnFrom } from "@/lib/learnCategory";
import { isPaymentProvider, shownPayee } from "@/lib/merchant-match";
import { getPaymentItem } from "@/lib/paymentDetails";
import { CreateContractFromTransactionsModal } from "@/features/transaktionen/components/CreateContractFromTransactionsModal";
import { LearnDialog } from "@/features/transaktionen/components/LearnDialog";
import { useCategories } from "@/hooks/useCategories";
import { useContracts } from "@/hooks/useContracts";
import { getCategorizationLogForTransaction, listMerchants } from "@/db/repositories/merchants";
import { listRules } from "@/db/repositories/rules";
import type { CategorizationAlternative, CategorizationLog } from "@/db/types";
import { nextSwatch } from "@/lib/categoryStyle";
import { showErrorToast } from "@/lib/errorToast";
import { kindOf, setTransactionKind, type TransactionKind } from "@/lib/transactionKind";
import { KIND_TOAST, offerToRemember } from "@/features/transaktionen/rememberKind";

const RULE_FIELD_LABELS: Record<string, string> = {
  purpose: "purpose",
  counterparty: "counterparty",
  amount: "amount",
  asset: "asset",
  custom: "custom",
};

const RULE_OPERATOR_LABELS: Record<string, string> = {
  contains: "contains",
  equals: "equals",
  approx: "approx",
};

function parseAlternatives(json: string | null | undefined): CategorizationAlternative[] {
  if (!json) return [];
  try {
    return JSON.parse(json) as CategorizationAlternative[];
  } catch {
    return [];
  }
}

/** Nicht jede Zuordnung steht im Protokoll. Woher sie kam, lässt sich trotzdem sagen. */
function stageWithoutLog(tx: TransactionWithTags) {
  if (tx.categorization_source === "manual") return "manual";
  if (tx.category_id === null) return "none";
  if (tx.categorization_source === "contract") return "contract";
  return tx.depot_kind ? "depot" : "purpose";
}

interface TransactionDrawerProps {
  transaction: TransactionWithTags | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

export function TransactionDrawer({ transaction, onOpenChange, onSaved }: TransactionDrawerProps) {
  const { t } = useTranslation(["transaktionen", "app", "kategorien"]);
  const currency = useCurrencySymbol();
  const queryClient = useQueryClient();
  const dateDisplayFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const { data: tags } = useTags();
  const { data: sparzwecke } = useSparzwecke();
  const { data: allCollections } = useQuery({
    queryKey: ["collections"],
    queryFn: listCollections,
  });
  const { data: categorizationLog } = useQuery({
    queryKey: ["categorization-log", transaction?.id],
    queryFn: () => getCategorizationLogForTransaction(transaction!.id),
    enabled: !!transaction,
  });
  const { data: paymentItem } = useQuery({
    queryKey: ["transactions", "payment-item", transaction?.id],
    queryFn: () => getPaymentItem(transaction!.id),
    enabled: !!transaction?.real_payee,
  });
  const { data: allMerchants } = useQuery({ queryKey: ["merchants", "all-for-transparency"], queryFn: listMerchants });
  const { data: allRules } = useQuery({ queryKey: ["rules"], queryFn: listRules });
  const { data: allCategoriesFlat } = useCategories();
  const activeCollections = (allCollections ?? []).filter((c: any) => c.is_deleted === 0 && c.status === "active");
  const [newTagName, setNewTagName] = useState("");
  const [ruleEditorOpen, setRuleEditorOpen] = useState(false);
  const [merchantEditorOpen, setMerchantEditorOpen] = useState(false);
  const [contractModalOpen, setContractModalOpen] = useState(false);
  const { data: contracts } = useContracts();
  const navigate = useNavigationStore((s) => s.navigate);
  const setContractId = useUiStore((s) => s.setContractId);
  const [learnDialogState, setLearnDialogState] = useState<{
    original: TransactionWithTags;
    newCategoryId: number;
    newCategoryName: string;
  } | null>(null);

  const [bookingDate, setBookingDate] = useState("");
  const [counterparty, setCounterparty] = useState("");
  const [purpose, setPurpose] = useState("");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [tagIds, setTagIds] = useState<number[]>([]);
  const [kind, setKind] = useState<TransactionKind>("normal");
  const [sparzweckId, setSparzweckId] = useState<number | null>(null);
  const [isReviewed, setIsReviewed] = useState(true);
  const [excludeFromStats, setExcludeFromStats] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [collectionIds, setCollectionIds] = useState<number[]>([]);

  const { data: customFields } = useCustomFields();
  const { data: initialCustomValues } = useTransactionCustomValues(transaction?.id ?? null);
  const [customValues, setCustomValues] = useState<Record<number, string>>({});

  useEffect(() => {
    if (initialCustomValues) {
      const map: Record<number, string> = {};
      for (const v of initialCustomValues) {
        map[v.custom_field_id] = v.value;
      }
      setCustomValues(map);
    }
  }, [initialCustomValues]);

  useEffect(() => {
    if (transaction) {
      setBookingDate(transaction.booking_date);
      setCounterparty(transaction.counterparty);
      setPurpose(transaction.purpose ?? "");
      setAmount((transaction.amount_cents / 100).toFixed(2).replace(".", ","));
      setCategoryId(transaction.category_id);
      setTagIds(transaction.tag_ids);
      setKind(kindOf(transaction));
      setSparzweckId(transaction.sparzweck_id);
      setIsReviewed(!!transaction.is_reviewed);
      setExcludeFromStats(!!transaction.exclude_from_stats);
      // Load collection memberships
      void getTransactionCollectionIds(transaction.id).then(setCollectionIds);
    }
  }, [transaction]);

  if (!transaction) return null;
  const isImported = transaction.source === "import";
  // Umbuchungen und Depotbuchungen haben keinen Händler, bei „PayPal“ allein wäre es der falsche.
  const payee = shownPayee(transaction);
  // „PayPal“ ist als Händler nur der Weg. Mit einer Kategorie daran bekäme sie jeder Einkauf.
  const merchantId = transaction.merchant_id && !isPaymentProvider(merchantLabel(transaction.merchant_id)) ? transaction.merchant_id : null;
  const merchantPossible = merchantId !== null || (kind === "normal" && !transaction.depot_kind && canLearnFrom(transaction));

  const contract = transaction.contract_id ? contracts?.find((c) => c.id === transaction.contract_id) : undefined;
  const contractPossible = !transaction.contract_id && kind !== "transfer" && !transaction.depot_kind && transaction.amount_cents !== 0;

  let extraFields: Record<string, string> = {};
  if (transaction.extra_fields_json) {
    try {
      extraFields = JSON.parse(transaction.extra_fields_json);
    } catch {
      extraFields = {};
    }
  }
  const extraFieldEntries = Object.entries(extraFields).filter(([, v]) => v);

  function merchantLabel(id: number | null | undefined): string {
    if (!id) return t("app:common.unknown");
    return allMerchants?.find((m) => m.id === id)?.display_name ?? `Händler #${id}`;
  }

  function categoryLabel(id: number | null | undefined): string {
    if (!id) return t("app:common.none");
    return allCategoriesFlat?.find((c) => c.id === id)?.name ?? `Kategorie #${id}`;
  }

  function ruleLabel(id: number | null | undefined): string {
    const rule = id ? allRules?.find((r) => r.id === id) : undefined;
    const condition = rule?.groups[0]?.conditions[0];
    if (!condition) return t("drawer.stage.manual");
    const fieldKey = RULE_FIELD_LABELS[condition.field] ?? condition.field;
    const operatorKey = RULE_OPERATOR_LABELS[condition.operator] ?? condition.operator;
    const fieldLabel = t(`kategorien:rules.condition.field.${fieldKey}`, fieldKey);
    const operatorLabel = t(`kategorien:rules.condition.operator.${operatorKey}`, operatorKey);
    return `${t("drawer.categorization.rule")}: ${fieldLabel} ${operatorLabel} „${condition.value}"`;
  }

  function stageLabel({ matched_by, rule_id, merchant_id }: CategorizationLog): string {
    if (transaction?.category_id === null) return t("drawer.stage.none");
    if (matched_by === "user_rule") return ruleLabel(rule_id);
    if (matched_by === "merchant_iban" || matched_by === "merchant_alias") return t("drawer.stage.merchant", { name: merchantLabel(merchant_id) });
    return t(`drawer.stage.${matched_by}`, { defaultValue: t("drawer.stage.none") });
  }

  /** Kategorien, die auch gepasst hätten, zum schnellen Umstellen */
  const alternatives = [...new Set(parseAlternatives(categorizationLog?.alternatives_json).map((a) => a.category_id))].filter((id): id is number => id !== null && id !== undefined && id !== categoryId);

  // Die Art der Buchung bestimmt die Kategorie. Zum Ändern muss sie zuerst wieder „Normal“ sein.
  const categoryLocked = kind !== "normal";
  const kontentransferCategoryId = allCategoriesFlat?.find((c) => c.template_key === "bank_kredit.kontentransfer")?.id ?? null;

  async function handleCreateTag() {
    if (!newTagName.trim()) return;
    const color = nextSwatch(tags?.length ?? 0);
    const id = await createTag(newTagName.trim(), color);
    setTagIds((prev) => [...prev, id]);
    setNewTagName("");
    void queryClient.invalidateQueries({ queryKey: ["tags"] });
  }

  async function handleSave() {
    if (!transaction) return;
    setSubmitting(true);
    try {
      const isManual = transaction.source === "manual";
      if (kind !== kindOf(transaction)) {
        await setTransactionKind([transaction.id], kind, sparzweckId, t(KIND_TOAST[kind]));
        if (kind !== "normal") offerToRemember(transaction, kind);
      }
      await updateTransaction(transaction.id, {
        category_id: categoryId,
        categorization_source: categoryId ? "manual" : "none",
        sparzweck_id: kind === "saving" ? sparzweckId : null,
        is_reviewed: isReviewed ? 1 : 0,
        exclude_from_stats: excludeFromStats ? 1 : 0,
        ...(isManual
          ? {
              booking_date: bookingDate,
              counterparty: counterparty.trim(),
              purpose: purpose.trim() || null,
              amount_cents: parseAmountToCents(amount),
            }
          : {}),
      });
      await setTransactionTags(transaction.id, tagIds);
      
      // Save custom fields
      if (customFields) {
        for (const field of customFields) {
          const val = customValues[field.id];
          await setCustomValue(transaction.id, field.id, val ?? null);
        }
      }

      toast.success(t("drawer.saved"));
      onSaved();

      const wasAutomatic = (
        ["rule", "contract", "transfer", "merchant", "similarity"] as string[]
      ).includes(transaction.categorization_source);
      const categoryChanged = categoryId !== null && categoryId !== transaction.category_id;
      if (wasAutomatic && categoryChanged && canLearnFrom(transaction)) {
        setLearnDialogState({
          original: transaction,
          newCategoryId: categoryId,
          newCategoryName: categoryLabel(categoryId),
        });
      } else {
        onOpenChange(false);
      }
    } catch (e) {
      showErrorToast(`${t("app:common.error")}: ${String(e)}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!transaction) return;
    await deleteManualTransaction(transaction.id);
    toast.success(t("app:common.success"));
    onSaved();
    onOpenChange(false);
  }

  return (
    <Sheet open={!!transaction} onOpenChange={onOpenChange}>
      <SheetContent className="w-[390px] overflow-y-auto sm:max-w-[390px]">
        <SheetHeader>
          <SheetTitle>{t("drawer.title")}</SheetTitle>
        </SheetHeader>

        <div className="mt-4 space-y-5">
          {isImported && (
            <div className="flex items-center gap-1.5 rounded-control bg-accent px-3 py-2 text-xs text-subtle">
              <Lock className="size-3.5" />
              {t("drawer.importedDataLock")}
            </div>
          )}

          {isImported ? (
            <div className="space-y-1 text-sm">
              <div className="font-medium text-ink">
                {payee.name}
                {payee.via && <span className="font-normal text-subtle"> {t("viaProvider", { name: payee.via })}</span>}
              </div>
              {paymentItem && <div className="text-ink">{paymentItem}</div>}
              {payee.via && <div className="text-subtle">{transaction.counterparty}</div>}
              {transaction.purpose && <div className="text-subtle">{transaction.purpose}</div>}
              <div className="flex items-center gap-2 text-xs text-subtle">
                <span>{formatDate(transaction.booking_date, dateDisplayFormat)}</span>
                <span className="num text-sm text-ink">{formatEur(transaction.amount_cents)}</span>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="tx-date">{t("drawer.bookingDate")}</Label>
                  <DateInput id="tx-date" max={todayIso()} value={bookingDate} onChange={setBookingDate} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tx-amount">{t("drawer.amount")}</Label>
                  <div className="relative">
                    <AmountInput
                      id="tx-amount"
                      value={amount}
                      onChange={setAmount}
                      className="pr-6 text-right"
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-subtle">
                      {currency}
                    </span>
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tx-counterparty">{t("drawer.counterparty")}</Label>
                <Input id="tx-counterparty" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tx-purpose">{t("drawer.purpose")}</Label>
                <Input id="tx-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5">
              {t("kind.label")}
              <InfoTooltip text={t("kind.help")} />
            </Label>
            <Segmented
              label={t("kind.label")}
              value={kind}
              options={(["normal", "transfer", "saving"] as const).map((value) => ({ value, label: t(`kind.${value}`) }))}
              onChange={(next) => {
                setKind(next);
                if (next === "transfer" && kontentransferCategoryId) setCategoryId(kontentransferCategoryId);
                if (next === "normal" && categoryId === kontentransferCategoryId) setCategoryId(null);
              }}
            />
          </div>
          {kind === "saving" && (
            <Select
              value={sparzweckId ? String(sparzweckId) : "none"}
              onValueChange={(v) => setSparzweckId(v === "none" ? null : Number(v))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t("app:common.none")}</SelectItem>
                {sparzwecke?.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label>{t("drawer.category")}</Label>
              {categoryLocked && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex cursor-help text-subtle" aria-label={t("categoryLocked")}>
                      <Lock className="size-3.5" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {t("drawer.categoryLockedHint")}
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
            <div>
              <CategorySelect
                value={categoryId}
                onChange={setCategoryId}
                amountCents={transaction.amount_cents}
                disabled={categoryLocked}
              />
            </div>
            {!categoryLocked && (
              <p className="text-xs text-subtle">
                {categorizationLog ? stageLabel(categorizationLog) : t(`drawer.stage.${stageWithoutLog(transaction)}`)}
              </p>
            )}
            {!categoryLocked && alternatives.length > 0 && (
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-subtle">
                {t("drawer.categorization.alternatives")}
                {alternatives.map((id) => (
                  <button key={id} type="button" onClick={() => setCategoryId(id)} className="rounded-pill border border-border px-2.5 py-1 text-ink hover:bg-fill">
                    {categoryLabel(id)}
                  </button>
                ))}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>{t("drawer.tags")}</Label>
            {tags && tags.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {tags.map((t) => {
                  const active = tagIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setTagIds((prev) =>
                          active ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                        )
                      }
                      aria-pressed={active}
                      className={cn("inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 text-xs", active ? "border-brand bg-brand/10 text-ink" : "border-border text-subtle hover:text-ink")}
                    >
                      <span className="size-2 rounded-full" style={{ backgroundColor: t.color }} aria-hidden="true" />
                      {t.name}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-subtle">{t("app:common.none")}</p>
            )}
            <div className="flex items-center gap-2 pt-1">
              <Input
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder={t("drawer.addTag")}
                maxLength={30}
                className="h-8 text-xs"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleCreateTag();
                  }
                }}
              />
              <Button size="sm" variant="ghost" onClick={() => void handleCreateTag()} disabled={!newTagName.trim()}>
                <Plus className="size-3.5" />
                {t("app:common.add")}
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Label htmlFor="tx-reviewed">{t("drawer.reviewed")}</Label>
            <Switch id="tx-reviewed" checked={isReviewed} onCheckedChange={setIsReviewed} />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="tx-exclude">{t("drawer.excludeFromStats")}</Label>
            <Switch id="tx-exclude" checked={excludeFromStats} onCheckedChange={setExcludeFromStats} />
          </div>

          {customFields && customFields.length > 0 && (
            <div className="pt-2">
              <Label className="mb-2 block text-sm">{t("drawer.customFields")}</Label>
              <div className="space-y-3">
                {customFields.map((field) => (
                  <div key={field.id} className="space-y-1.5">
                    <Label htmlFor={`cf-${field.id}`} className="text-xs font-normal text-subtle">{field.name}</Label>
                    <Input
                      id={`cf-${field.id}`}
                      type={field.data_type === "integer" || field.data_type === "decimal" ? "number" : field.data_type === "date" || field.data_type === "datetime" ? "date" : "text"}
                      className="h-8"
                      value={customValues[field.id] ?? ""}
                      onChange={(e) => setCustomValues((prev) => ({ ...prev, [field.id]: e.target.value }))}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {extraFieldEntries.length > 0 && (
            <Collapsible>
              <CollapsibleTrigger className="flex items-center gap-1 text-sm text-brand">
                <ChevronDown className="size-4" />
                {t("drawer.moreBankData")}
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2 space-y-1.5">
                {extraFieldEntries.map(([key, value]) => (
                  <div key={key} className="flex justify-between gap-2 text-xs">
                    <span className="text-subtle">{t(`app:import.roles.${key as "purpose"}`, { defaultValue: key })}</span>
                    <span className="text-right text-ink">{value}</span>
                  </div>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )}

          <div className="pt-2">
            <Label className="mb-2 block text-sm">{t("drawer.collections")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {activeCollections.map((col) => {
                const isIn = collectionIds.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => {
                      void (async () => {
                        if (isIn) {
                          await removeTransactionFromCollection(col.id, transaction.id);
                          setCollectionIds((prev) => prev.filter((id) => id !== col.id));
                        } else {
                          await addTransactionsToCollection(col.id, [transaction.id]);
                          setCollectionIds((prev) => [...prev, col.id]);
                        }
                      })();
                    }}
                    className={`rounded-pill border px-2.5 py-1 text-xs transition-colors ${
                      isIn
                        ? "border-brand bg-brand text-on-brand"
                        : "border-border bg-accent text-ink hover:bg-accent/70"
                    }`}
                  >
                    {col.name}
                  </button>
                );
              })}
              {activeCollections.length === 0 && (
                <p className="text-xs text-subtle">{t("app:common.none")}</p>
              )}
            </div>
          </div>

          <div className="space-y-2 pt-2">
            {contract && (
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  onOpenChange(false);
                  setContractId(contract.id);
                  navigate("vertraege");
                }}
              >
                <FileSignature />
                <span className="truncate">{t("drawer.openContract", { name: contract.name })}</span>
              </Button>
            )}
            {contractPossible && (
              <Button variant="outline" className="w-full" onClick={() => setContractModalOpen(true)}>
                <FileSignature />
                {t("drawer.createContract")}
              </Button>
            )}
            {merchantPossible && (
              <Button variant="outline" className="w-full" onClick={() => setMerchantEditorOpen(true)}>
                <Store />
                <span className="truncate">{merchantId ? t("drawer.editMerchant", { name: merchantLabel(merchantId) }) : t("drawer.createMerchant")}</span>
              </Button>
            )}
            <Button variant="outline" className="w-full" onClick={() => setRuleEditorOpen(true)}>
              {t("drawer.categorization.rule")} {t("app:common.create").toLowerCase()}
            </Button>
          </div>
        </div>

        {merchantEditorOpen && (
          <MerchantEditorModal merchantId={merchantId} from={transaction} defaultCategoryId={categoryId} onClose={() => setMerchantEditorOpen(false)} />
        )}
        <CreateContractFromTransactionsModal
          open={contractModalOpen}
          onOpenChange={setContractModalOpen}
          selectedIds={[transaction.id]}
          onCompleted={() => {
            onSaved();
            onOpenChange(false);
          }}
        />
        <RuleEditorModal
          open={ruleEditorOpen}
          rule={null}
          defaultCategoryId={categoryId}
          defaultConditions={[
            // Bei PayPal träfe der Empfänger jeden Einkauf.
            payee.via && transaction.purpose?.includes(payee.name) ? { field: "purpose", operator: "contains", value: payee.name } : { field: "counterparty", operator: "equals", value: counterparty },
          ]}
          onOpenChange={setRuleEditorOpen}
          onSaved={() => {
            // Nothing specific needed, user might save tx afterwards
          }}
        />

        <SheetFooter className="mt-6 flex-row justify-between sm:justify-between">
          {transaction.source === "manual" ? (
            <Button variant="ghost" className="text-negative" onClick={() => void handleDelete()}>
              <Trash2 />
              {t("app:common.delete")}
            </Button>
          ) : (
            <span />
          )}
          <Button
            onClick={() => void handleSave()}
            disabled={submitting || (!isImported && (!counterparty.trim() || !amount.trim()))}
          >
            {t("app:common.save")}
          </Button>
        </SheetFooter>
      </SheetContent>
      {learnDialogState && (
        <LearnDialog
          open={!!learnDialogState}
          onOpenChange={(o) => {
            if (!o) {
              setLearnDialogState(null);
              onOpenChange(false);
            }
          }}
          transaction={learnDialogState.original}
          newCategoryId={learnDialogState.newCategoryId}
          newCategoryName={learnDialogState.newCategoryName}
          onDone={() => {
            setLearnDialogState(null);
            onOpenChange(false);
          }}
        />
      )}
    </Sheet>
  );
}
