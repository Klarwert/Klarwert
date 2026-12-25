import { TriangleAlert, MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InfoTooltip } from "@/components/InfoTooltip";
import { Button } from "@/components/ui/button";
import { Sparkline } from "@/components/charts/Sparkline";
import { formatEur } from "@/lib/money";
import { formatDate, timestampToIsoDate } from "@/lib/dates";
import { useSettingsStore } from "@/stores/settingsStore";
import { cn } from "@/lib/utils";
import type { AssetWithOwners } from "@/db/repositories/assets";
import type { Person } from "@/db/types";
import { useTranslation } from "react-i18next";

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  giro: "Girokonto",
  tagesgeld: "Tagesgeld",
  kreditkarte: "Kreditkarte",
  depot: "Depot",
  darlehen: "Darlehen",
};

const VALUABLE_TYPE_LABELS: Record<string, string> = {
  bausparvertrag: "Bausparvertrag",
  bargeld: "Bargeld",
  sonstiges: "Sonstiges",
};

interface AssetListRowProps {
  asset: AssetWithOwners;
  balanceCents: number;
  sparklineValues: number[];
  persons: Person[];
  isStale: boolean;
  hasAnchor: boolean;
  onRowClick?: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onUpdateValue: () => void;
  onNewImport: () => void;
  onEditImportFormat?: () => void;
}

export function AssetListRow({
  asset,
  balanceCents,
  sparklineValues,
  persons,
  isStale,
  hasAnchor,
  onRowClick,
  onEdit,
  onDelete,
  onUpdateValue,
  onNewImport,
  onEditImportFormat,
}: AssetListRowProps) {
  const { t } = useTranslation(["vermoegen", "app"]);
  const dateDisplayFormat = useSettingsStore((s) => s.dateDisplayFormat);
  const typeLabel =
    asset.kind === "account"
      ? t(`vermoegen:accountType.${asset.account_type ?? ""}`, ACCOUNT_TYPE_LABELS[asset.account_type ?? ""])
      : t(`vermoegen:valuableType.${asset.valuable_type ?? ""}`, VALUABLE_TYPE_LABELS[asset.valuable_type ?? ""]);
  const ownerNames = persons
    .filter((p) => asset.owner_ids.includes(p.id))
    .map((p) => p.name)
    .join(", ");

  const isDepot = asset.account_type === "depot";
  const lastImport = asset.last_import_at
    ? t("vermoegen:lastImported", { date: formatDate(timestampToIsoDate(asset.last_import_at), dateDisplayFormat) })
    : t("vermoegen:notImported");
  const details = [typeLabel, ownerNames || t("vermoegen:noOwner"), isDepot ? t("vermoegen:depotLiveValue") : asset.kind === "account" && lastImport];

  return (
    <div
      role={onRowClick ? "button" : undefined}
      tabIndex={onRowClick ? 0 : undefined}
      onClick={onRowClick}
      onKeyDown={onRowClick ? (e) => { if (e.key === "Enter" || e.key === " ") onRowClick(); } : undefined}
      className={cn(
        "flex items-center gap-4 rounded-control border border-transparent px-3 py-3",
        isStale && "border-warning/60 bg-warning/5",
        onRowClick && "cursor-pointer transition-colors hover:bg-accent",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-ink">{asset.name}</p>
        <p className="mt-0.5 truncate text-xs text-subtle">{details.filter(Boolean).join(" · ")}</p>
        {asset.kind === "account" && !hasAnchor && (
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              className="rounded-pill bg-warning/15 px-2.5 py-0.5 text-xs font-medium text-warning hover:bg-warning/25"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateValue();
              }}
            >
              {t("vermoegen:unconfirmedBalance")}
            </button>
            <InfoTooltip text={t("vermoegen:unconfirmedBalanceInfo")} />
          </div>
        )}
      </div>

      {asset.kind === "account" && <Sparkline values={sparklineValues} />}

      <div className="num w-28 shrink-0 text-right text-sm font-medium text-ink">
        {formatEur(balanceCents)}
      </div>

      <div className="flex min-w-[108px] shrink-0 items-center justify-end gap-1">
        {asset.kind === "account" && !isDepot && (
          <Button
            size="sm"
            variant="ghost"
            onClick={(e) => { e.stopPropagation(); onNewImport(); }}
            className={isStale ? "text-warning" : undefined}
          >
            {isStale && <TriangleAlert className="size-3.5" />}
            Import
          </Button>
        )}
        {asset.kind === "valuable" && (
          <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); onUpdateValue(); }}>
            {t("vermoegen:updateValueBtn")}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" aria-label={t("app:common.more")} onClick={(e) => e.stopPropagation()}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onSelect={onEdit}>{t("app:common.edit")}</DropdownMenuItem>
            {asset.kind === "account" && !isDepot && <DropdownMenuItem onSelect={onUpdateValue}>{t("vermoegen:setBalance")}</DropdownMenuItem>}
            {asset.kind === "account" && <DropdownMenuItem onSelect={onEditImportFormat}>{t("vermoegen:editImportFormat")}</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-negative" onSelect={onDelete}>
              {t("app:common.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
