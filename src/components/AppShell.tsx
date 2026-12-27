import { lazy, Suspense, useEffect, useState, type ComponentType, type LazyExoticComponent } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Globalbar } from "@/components/Globalbar";
import { PageHiddenContext } from "@/components/pageHidden";
import { Sidebar } from "@/components/Sidebar";
import { UpdateQuestion } from "@/components/UpdateQuestion";
import { ImportHost } from "@/features/import/ImportHost";
import { BackgroundSync } from "@/features/sync/BackgroundSync";
import { useAutoLock } from "@/features/schutz/useAutoLock";
import { RenewalBanner } from "@/features/sync/RenewalBanner";
import { SyncPrompt } from "@/features/sync/SyncPrompt";
import { UebersichtPage } from "@/features/uebersicht/UebersichtPage";
import { useFeedbackStore } from "@/stores/feedbackStore";
import { useNavigationStore, type PageKey } from "@/stores/navigationStore";
import { useSearchStore } from "@/stores/searchStore";
import { useSyncStore } from "@/stores/syncStore";
import { useUiStore } from "@/stores/uiStore";

const QuickSearch = lazy(() => import("@/features/suche/QuickSearch").then((m) => ({ default: m.QuickSearch })));
const AddAccountHost = lazy(() => import("@/features/sync/AddAccountHost").then((m) => ({ default: m.AddAccountHost })));
const OwnAccountsDialog = lazy(() => import("@/features/vermoegen/components/OwnAccountsDialog").then((m) => ({ default: m.OwnAccountsDialog })));
const RenewalHost = lazy(() => import("@/features/sync/RenewalHost").then((m) => ({ default: m.RenewalHost })));
const FeedbackHost = lazy(() => import("@/features/feedback/FeedbackHost").then((m) => ({ default: m.FeedbackHost })));

/** Die Startseite ist sofort da, alle anderen Seiten lädt die App erst beim ersten Öffnen. */
const PAGES: Record<PageKey, ComponentType | LazyExoticComponent<ComponentType>> = {
  uebersicht: UebersichtPage,
  vermoegen: lazy(() => import("@/features/vermoegen/VermoegenPage").then((m) => ({ default: m.VermoegenPage }))),
  depot: lazy(() => import("@/features/depot/DepotPage").then((m) => ({ default: m.DepotPage }))),
  transaktionen: lazy(() => import("@/features/transaktionen/TransaktionenPage").then((m) => ({ default: m.TransaktionenPage }))),
  kategorien: lazy(() => import("@/features/kategorien/KategorienPage").then((m) => ({ default: m.KategorienPage }))),
  vertraege: lazy(() => import("@/features/vertraege/VertraegePage").then((m) => ({ default: m.VertraegePage }))),
  sammlungen: lazy(() => import("@/features/sammlungen/SammlungenPage").then((m) => ({ default: m.SammlungenPage }))),
  budgets: lazy(() => import("@/features/budgets/BudgetsPage").then((m) => ({ default: m.BudgetsPage }))),
  steuer: lazy(() => import("@/features/steuer/SteuerPage").then((m) => ({ default: m.SteuerPage }))),
  rechner: lazy(() => import("@/features/rechner/RechnerPage").then((m) => ({ default: m.RechnerPage }))),
  profil: lazy(() => import("@/features/profil/ProfilPage").then((m) => ({ default: m.ProfilPage }))),
};

function PageView({ page, hidden = false }: { page: PageKey; hidden?: boolean }) {
  const Page = PAGES[page];
  return (
    <main hidden={hidden} className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-2 lg:px-8">
      <div className="mx-auto h-full max-w-[1240px]">
        <ErrorBoundary>
          <Suspense fallback={null}>
            <PageHiddenContext.Provider value={hidden}>
              <Page />
            </PageHiddenContext.Provider>
          </Suspense>
        </ErrorBoundary>
      </div>
    </main>
  );
}

export function AppShell() {
  useAutoLock();
  const feedbackOpen = useFeedbackStore((s) => s.view !== null);
  const searchOpen = useSearchStore((s) => s.isOpen);
  const setSearchOpen = useSearchStore((s) => s.setOpen);
  // Einmal geöffnet bleibt es bereit, sonst ginge ein laufender Import daraus verloren.
  const addAccountOpen = useUiStore((s) => s.addAccount.open);
  const [addAccountReady, setAddAccountReady] = useState(addAccountOpen);
  if (addAccountOpen && !addAccountReady) setAddAccountReady(true);
  const ownAccountsOpen = useUiStore((s) => s.ownAccountsOpen);
  const renewing = useSyncStore((s) => s.renewals.length > 0);
  const currentPage = useNavigationStore((s) => s.currentPage);
  const origin = useNavigationStore((s) => s.origin);
  const back = useNavigationStore((s) => s.back);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      // Über einem offenen Dialog ginge dort Eingegebenes verloren.
      if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) setSearchOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setSearchOpen]);

  // Wie im Browser: Cmd+[ oder Alt+Pfeil links und die Zurück-Taste der Maus.
  useEffect(() => {
    if (!origin) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey && event.key === "[") || (event.altKey && event.key === "ArrowLeft")) {
        event.preventDefault();
        back();
      }
    };
    const onMouse = (event: MouseEvent) => {
      if (event.button === 3) back();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [origin, back]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-canvas">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Globalbar />
        <RenewalBanner />
        <UpdateQuestion />
        {/* Die Ausgangsseite bleibt verdeckt stehen: Scrollstelle und Einstellungen sind beim Zurück unverändert.
            key: Nach einem Fehler hilft es, einfach auf eine andere Seite zu wechseln. */}
        <PageView key={origin ?? currentPage} page={origin ?? currentPage} hidden={origin !== null} />
        {origin && <PageView key="target" page={currentPage} />}
      </div>
      <BackgroundSync />
      <SyncPrompt />
      <ImportHost />
      {/* key: Beim nächsten Öffnen gibt es einen neuen Versuch. */}
      <ErrorBoundary key={`${searchOpen}-${feedbackOpen}`} overlay>
        <Suspense fallback={null}>
          {searchOpen && <QuickSearch onClose={() => setSearchOpen(false)} />}
          {feedbackOpen && <FeedbackHost />}
        </Suspense>
      </ErrorBoundary>
      <ErrorBoundary overlay>
        <Suspense fallback={null}>
          {addAccountReady && <AddAccountHost />}
          {renewing && <RenewalHost />}
          {ownAccountsOpen && <OwnAccountsDialog />}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}
