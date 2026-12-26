import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppWindow, Bitcoin, ChevronLeft, ChevronRight, CreditCard, Landmark, LineChart, Search, type LucideIcon } from "lucide-react";
import { FileDrop } from "@/components/FileDrop";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ImportWizard } from "@/features/import/ImportWizard";
import { useFileImport } from "@/features/import/useFileImport";
import { useFeedbackStore } from "@/stores/feedbackStore";
import { PROVIDERS, searchProviders, type Provider, type ProviderGroup, type Text } from "@/lib/providers/guides";
import type { ConnectTarget } from "@/stores/syncStore";
import type { AssetCreatePrefill } from "@/stores/uiStore";
import { BrokerImportDialog } from "./BrokerImportDialog";
import { ConnectDialog } from "./ConnectDialog";
import { useSyncActions } from "./useSync";

const GROUPS: { key: ProviderGroup; icon: LucideIcon }[] = [
  { key: "bank", icon: Landmark },
  { key: "card", icon: CreditCard },
  { key: "broker", icon: LineChart },
  { key: "crypto", icon: Bitcoin },
  { key: "app", icon: AppWindow },
];
const ICONS = Object.fromEntries(GROUPS.map((g) => [g.key, g.icon])) as Record<ProviderGroup, LucideIcon>;

interface Props {
  open: boolean;
  /** Gleich die Anleitung dieses Anbieters zeigen */
  providerId?: string | null;
  onOpenChange: (open: boolean) => void;
  /** Konto, Depot oder Sachwert von Hand anlegen */
  onCreateManually: (prefill: AssetCreatePrefill) => void;
}

/**
 * Einstieg nach Anbieter statt nach Methode: Niemand muss vorher wissen, wie seine Bank angebunden
 * ist. Je Anbieter gibt es den automatischen Abruf, eine Anleitung für die Datei oder beides.
 */
export function AddAccountDialog({ open, providerId, onOpenChange, onCreateManually }: Props) {
  const { t } = useTranslation("sync");
  const { reload } = useSyncActions();
  const { receivePaypal } = useFileImport();
  const openFeedback = useFeedbackStore((s) => s.open);
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState<Provider | null>(null);
  const [target, setTarget] = useState<ConnectTarget | null>(null);
  const [job, setJob] = useState<{ provider: Provider; files: File[] } | null>(null);

  useEffect(() => {
    if (open && providerId) setProvider(PROVIDERS.find((p) => p.id === providerId) ?? null);
  }, [open, providerId]);

  function close() {
    onOpenChange(false);
    setProvider(null);
    setQuery("");
  }

  /** Der Bericht von PayPal nennt meist nur die Läden zu den Buchungen der Bank. Erst sonst wird er ein Konto. */
  async function openFiles(chosen: Provider, files: File[]) {
    const done = chosen.id === "paypal" && (await receivePaypal(files[0]).catch(() => false));
    if (!done) setJob({ provider: chosen, files });
  }

  const createManually = (prefill: AssetCreatePrefill) => {
    close();
    onCreateManually(prefill);
  };

  const showGuides = () => {
    setProvider(job?.provider ?? null);
    setJob(null);
    onOpenChange(true);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent className="flex max-h-[85vh] max-w-[560px] flex-col">
          {provider ? (
            <Guide
              provider={provider}
              onBack={() => setProvider(null)}
              onConnect={(next) => {
                close();
                setTarget({ ...next, connectionId: null });
              }}
              onFiles={(files) => {
                close();
                void openFiles(provider, files);
              }}
              onCreateManually={createManually}
              onReport={(text) => {
                close();
                openFeedback("bug", text);
              }}
            />
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t("add.title")}</DialogTitle>
                <DialogDescription>{t("add.description")}</DialogDescription>
              </DialogHeader>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
                <Input autoFocus className="pl-9" value={query} aria-label={t("add.search")} placeholder={t("add.search")} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <ProviderList query={query} onSelect={setProvider} />
              <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-3 text-sm">
                <button type="button" className="text-brand hover:underline" onClick={() => createManually({ kind: "valuable" })}>
                  {t("add.valuable")}
                </button>
                <button type="button" className="text-brand hover:underline" onClick={() => createManually({ kind: "account" })}>
                  {t("add.manual")}
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {target && <ConnectDialog target={target} onClose={() => setTarget(null)} />}
      {job?.provider.file === "depot" && <BrokerImportDialog files={job.files} provider={job.provider.id === "other-broker" ? undefined : job.provider.name} onShowGuides={showGuides} onClose={() => setJob(null)} />}
      {job?.provider.file === "account" && (
        <ImportWizard
          assetId={null}
          provider={job.provider.id === "other-bank" ? undefined : job.provider.name}
          newAccount={{ name: null, type: job.provider.group === "card" && job.provider.id !== "paypal" ? "kreditkarte" : "giro" }}
          file={job.files[0]}
          onShowGuides={showGuides}
          onCompleted={() => void reload()}
          onClose={() => setJob(null)}
        />
      )}
    </>
  );
}

function ProviderList({ query, onSelect }: { query: string; onSelect: (provider: Provider) => void }) {
  const { t } = useTranslation("sync");
  const found = useMemo(() => searchProviders(query), [query]);
  const sections = query.trim()
    ? [{ key: "found", label: null, providers: found }]
    : [
        { key: "popular", label: t("add.popular"), providers: PROVIDERS.filter((p) => p.popular) },
        ...GROUPS.map(({ key }) => ({ key, label: t(`add.groups.${key}`), providers: PROVIDERS.filter((p) => p.group === key) })),
      ];

  return (
    <div className="-mx-2 min-h-[320px] flex-1 overflow-y-auto px-2">
      {found.length === 0 && (
        <div className="space-y-2 py-6 text-center">
          <p className="text-sm text-subtle">{t("add.notFound")}</p>
          {["other-bank", "other-broker"].map((id) => {
            const other = PROVIDERS.find((p) => p.id === id);
            return other ? (
              <Button key={id} variant="outline" size="sm" className="mx-1" onClick={() => onSelect(other)}>
                {t(`add.other.${id === "other-bank" ? "bank" : "broker"}`)}
              </Button>
            ) : null;
          })}
        </div>
      )}
      {sections.map(({ key, label, providers }) => (
        <section key={key} className="mb-4 last:mb-0">
          {label && <h3 className="mb-1 px-2 text-xs font-medium text-subtle">{label}</h3>}
          <ul>
            {providers.map((p) => {
              const Icon = ICONS[p.group];
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => onSelect(p)} className="flex w-full items-center gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-accent">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-brand/10 text-brand">
                      <Icon className="size-4" />
                    </span>
                    <span className="flex-1 truncate text-sm text-ink">{providerName(p, t)}</span>
                    <span className="shrink-0 text-xs text-subtle">{t(p.connect ? "add.way.auto" : p.group === "bank" ? "add.way.maybe" : p.file === "none" ? "add.way.manual" : "add.way.file")}</span>
                    <ChevronRight className="size-4 shrink-0 text-subtle/60" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

type T = ReturnType<typeof useTranslation<"sync">>["t"];

/** Die beiden Auffang-Einträge haben keinen Eigennamen und werden übersetzt. */
const providerName = (p: Provider, t: T) => (p.id === "other-bank" ? t("add.other.bank") : p.id === "other-broker" ? t("add.other.broker") : p.name);

interface GuideProps {
  provider: Provider;
  onBack: () => void;
  onConnect: (target: Omit<ConnectTarget, "connectionId">) => void;
  onFiles: (files: File[]) => void;
  onCreateManually: (prefill: AssetCreatePrefill) => void;
  onReport: (text: string) => void;
}

function Guide({ provider, onBack, onConnect, onFiles, onCreateManually, onReport }: GuideProps) {
  const { t, i18n } = useTranslation("sync");
  const text = (value: Text) => value[i18n.language === "en" ? 1 : 0];
  const name = providerName(provider, t);
  // Der Abruf über die Bankschnittstelle geht bei vielen Banken, welche dabei sind, zeigt die Liste dort.
  const connect = provider.connect ?? (provider.group === "bank" ? { provider: "enable_banking" as const, bankName: null } : null);
  const isDepot = provider.group === "broker" || provider.group === "crypto" || provider.file === "depot";

  return (
    <div className="space-y-5 overflow-y-auto">
      <DialogHeader>
        <button type="button" onClick={onBack} className="-ml-1 mb-1 flex w-fit items-center text-sm text-brand hover:underline">
          <ChevronLeft className="size-4" />
          {t("add.back")}
        </button>
        <DialogTitle>{name}</DialogTitle>
        <DialogDescription>{t(provider.connect ? "guide.introAuto" : connect ? "guide.introMaybe" : provider.file === "none" ? "guide.introManual" : "guide.introFile")}</DialogDescription>
      </DialogHeader>

      {connect && (
        <div className="space-y-2">
          <Button className="w-full" onClick={() => onConnect(connect)}>
            {t("guide.connect")}
          </Button>
          <p className="text-xs text-subtle">{t("add.privacy")}</p>
        </div>
      )}

      {provider.file === "none" ? (
        <div className="space-y-4">
          {provider.steps.map((step) => (
            <p key={step[0]} className="text-sm text-ink">
              {text(step)}
            </p>
          ))}
          <p className="text-sm text-subtle">{t(isDepot ? "guide.manualDepot" : "guide.manualAccount")}</p>
          <Button className="w-full" variant={provider.group === "bank" ? "outline" : "default"} onClick={() => onCreateManually({ kind: "account", accountType: isDepot ? "depot" : "giro", provider: ["other-bank", "other-broker"].includes(provider.id) ? "" : provider.name })}>
            {t(isDepot ? "guide.createDepot" : "guide.createAccount")}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {connect && <h3 className="border-t border-border pt-4 text-sm font-medium text-ink">{t("guide.orFile")}</h3>}
          <ol className="space-y-3">
            {provider.steps.map((step, i) => (
              <li key={step[0]} className="flex gap-3 text-sm text-ink">
                <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/10 text-xs font-semibold text-brand">{i + 1}</span>
                <span className="pt-0.5">{text(step)}</span>
              </li>
            ))}
          </ol>
          {(provider.note ?? provider.unproven) && (
            <div className="space-y-1 rounded-control bg-fill px-3 py-2 text-xs text-subtle">
              {provider.note && <p>{text(provider.note)}</p>}
              {provider.unproven && <p>{t("guide.unproven")}</p>}
            </div>
          )}
          <FileDrop title={t("guide.file")} hint={t(provider.file === "depot" ? "broker.chooseHint" : "guide.fileHint")} accept=".csv,.xlsx,.txt" multiple={provider.file === "depot"} onFiles={onFiles} />
        </div>
      )}

      <div className="flex justify-end text-xs">
        <button
          type="button"
          className="text-subtle hover:underline"
          onClick={() => onReport(t("guide.reportText", { name }))}
        >
          {t("guide.report")}
        </button>
      </div>
    </div>
  );
}
