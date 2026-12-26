import { useRef, useState, type RefObject } from "react";
import { Download, Maximize2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FlowChart, type FlowItem } from "@/components/charts/FlowChart";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { chartToSvg, svgToPng } from "@/lib/chartImage";
import { showErrorToast } from "@/lib/errorToast";
import { saveFile } from "@/lib/saveFile";

interface MoneyFlowCardProps {
  sources: FlowItem[];
  targets: FlowItem[];
  centerLabel: string;
  /** Zeitraum, steht im Vollbild und auf dem Bild */
  period: string;
}

/** Was im Vollbild neben dem Diagramm Platz braucht: Rand des Fensters, Überschrift und Innenabstand */
const FULLSCREEN_CHROME = 180;

function SaveImageMenu({ chart, period }: { chart: RefObject<HTMLDivElement | null>; period: string }) {
  const { t } = useTranslation(["uebersicht", "app"]);

  async function saveImage(type: "png" | "svg") {
    const svg = chart.current?.querySelector("svg");
    if (!svg) return;
    try {
      const image = chartToSvg(svg, t("uebersicht:widgets.money_flow"), period);
      const name = `${t("uebersicht:widgets.money_flow")} ${period}`.replace(/[\\/:*?"<>|]/g, "-");
      if (await saveFile(name, type, type === "svg" ? image.svg : await svgToPng(image))) toast.success(t("uebersicht:flow.saved"));
    } catch (e) {
      showErrorToast(e instanceof Error ? e : String(e));
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-7 text-subtle hover:text-ink" aria-label={t("uebersicht:flow.save")} title={t("uebersicht:flow.save")}>
          <Download className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void saveImage("png")}>{t("uebersicht:flow.png")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void saveImage("svg")}>{t("uebersicht:flow.svg")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function MoneyFlowCard({ sources, targets, centerLabel, period }: MoneyFlowCardProps) {
  const { t } = useTranslation("uebersicht");
  const [open, setOpen] = useState(false);
  const small = useRef<HTMLDivElement>(null);
  const large = useRef<HTMLDivElement>(null);
  const title = t("widgets.money_flow");
  const hasData = targets.some((item) => item.cents > 0);
  // Ein Klick führt zu den Buchungen. Das Vollbild darf dann nicht davor stehen bleiben.
  const closing = (items: FlowItem[]) => items.map((item) => ({ ...item, onClick: item.onClick && (() => { setOpen(false); item.onClick?.(); }) }));

  return (
    <section className="card p-6">
      <div className="mb-4 flex min-h-9 items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {hasData && (
          <div className="-mr-2 flex">
            <SaveImageMenu chart={small} period={period} />
            <Button variant="ghost" size="icon" className="size-7 text-subtle hover:text-ink" aria-label={t("flow.fullscreen")} title={t("flow.fullscreen")} onClick={() => setOpen(true)}>
              <Maximize2 className="size-3.5" />
            </Button>
          </div>
        )}
      </div>
      {hasData ? (
        <div ref={small}>
          <FlowChart sources={sources} targets={targets} centerLabel={centerLabel} label={title} />
        </div>
      ) : (
        <p className="text-sm text-subtle">{t("noData")}</p>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="h-[calc(100vh-2rem)] max-h-none max-w-none grid-rows-[auto_minmax(0,1fr)] gap-6 p-8">
          <div className="flex items-start justify-between gap-4 pr-5">
            <div>
              <DialogTitle className="text-xl font-semibold">{title}</DialogTitle>
              <DialogDescription className="mt-1 text-sm text-subtle">{period}</DialogDescription>
            </div>
            {/* Auf einer Höhe mit dem Schließen-Kreuz */}
            <div className="-mt-6">
              <SaveImageMenu chart={large} period={period} />
            </div>
          </div>
          <div ref={large} className="overflow-y-auto">
            <FlowChart sources={closing(sources)} targets={closing(targets)} centerLabel={centerLabel} label={title} height={window.innerHeight - FULLSCREEN_CHROME} />
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
