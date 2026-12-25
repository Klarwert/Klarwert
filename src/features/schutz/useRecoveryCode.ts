import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSetting, setSetting } from "@/db/repositories/settings";
import { useProtectionStore } from "@/stores/protectionStore";

const KEY = ["setting", "recovery_code_noted"] as const;

/** Ist der Code des jetzigen Schlüssels sicher abgelegt? `undefined`, solange das unklar ist. */
export function useRecoveryCodeNoted(): boolean | undefined {
  const keyId = useProtectionStore((s) => s.status?.key_id);
  const { data: noted } = useQuery({ queryKey: KEY, queryFn: () => getSetting("recovery_code_noted") });
  return keyId && noted !== undefined ? noted === keyId : undefined;
}

export function useConfirmRecoveryCode(): () => Promise<void> {
  const keyId = useProtectionStore((s) => s.status?.key_id);
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await setSetting("recovery_code_noted", keyId ?? "");
    await queryClient.invalidateQueries({ queryKey: KEY });
  }, [keyId, queryClient]);
}
