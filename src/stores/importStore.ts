import { create } from "zustand";
import type { ImportFileKey, ImportFileKind } from "@/db/repositories/importFiles";

/** Eine Datei, bei der Thesarium nachfragen muss. */
export interface OpenFile {
  file: File;
  key: ImportFileKey;
  kind: ImportFileKind;
}

interface ImportState {
  /** Der zentrale Dialog „Importieren“ */
  dialogOpen: boolean;
  setDialogOpen: (open: boolean) => void;
  /** Wartende Dateien, eine nach der anderen */
  queue: OpenFile[];
  enqueue: (files: OpenFile[]) => void;
  next: () => void;
}

export const useImportStore = create<ImportState>((set) => ({
  dialogOpen: false,
  setDialogOpen: (dialogOpen) => set({ dialogOpen }),
  queue: [],
  enqueue: (files) => set((s) => ({ queue: [...s.queue, ...files], dialogOpen: false })),
  next: () => set((s) => ({ queue: s.queue.slice(1) })),
}));
