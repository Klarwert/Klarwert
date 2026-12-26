import { useSyncStore } from "@/stores/syncStore";
import { ConnectDialog } from "./ConnectDialog";

/** Meldet abgelaufene Verbindungen neu an, eine nach der anderen. */
export function RenewalHost() {
  const target = useSyncStore((s) => s.renewals[0]);
  const finish = useSyncStore((s) => s.finishRenewal);
  return target ? <ConnectDialog key={target.connectionId} target={target} onClose={finish} /> : null;
}
