import { disconnect } from "@/lib/sync/connect";
import { showApprovalNotice } from "./approvalNotice";

/** Trennt eine Bank und sagt es, wenn ihre Freigabe trotzdem weitergilt. */
export async function disconnectBank(bank: { id: number; name: string }): Promise<void> {
  if (!(await disconnect(bank.id))) showApprovalNotice([bank.name]);
}
