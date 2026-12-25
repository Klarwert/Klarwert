import type { AssetWithOwners } from "@/db/repositories/assets";
import type { SecurityValue } from "@/features/depot/components/SecurityFields";
import { SavingsPlansCard } from "@/features/depot/components/SavingsPlansCard";
import { TargetsCard } from "@/features/depot/components/TargetsCard";
import { WatchlistCard } from "@/features/depot/components/WatchlistCard";
import type { PortfolioReport } from "@/lib/portfolio/report";

export function PlanningTab({ report, depots, securities, onCompare }: { report: PortfolioReport; depots: AssetWithOwners[]; securities: SecurityValue[]; onCompare: (security: SecurityValue) => void }) {
  return (
    <div className="space-y-4">
      <TargetsCard report={report} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SavingsPlansCard depots={depots} securities={securities} />
        <WatchlistCard securities={securities} onCompare={onCompare} />
      </div>
    </div>
  );
}
