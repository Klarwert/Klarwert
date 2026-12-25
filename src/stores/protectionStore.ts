import { create } from "zustand";
import { getProtectionStatus, type ProtectionStatus } from "@/lib/protection";

interface ProtectionState {
  status: ProtectionStatus | null;
  /** Fragt den nativen Teil. Beim Start öffnet das zugleich die Datenbank. */
  refresh: () => Promise<ProtectionStatus>;
}

export const useProtectionStore = create<ProtectionState>((set) => ({
  status: null,
  refresh: async () => {
    const status = await getProtectionStatus();
    set({ status });
    return status;
  },
}));
