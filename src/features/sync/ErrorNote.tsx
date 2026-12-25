import { TriangleAlert } from "lucide-react";
import type { SyncError } from "@/lib/sync/types";
import { useSyncErrorText } from "./useSync";

/** Was ist passiert und was hilft, darunter die ursprüngliche Meldung des Anbieters. */
export function ErrorNote({ error }: { error: Pick<SyncError, "code" | "technicalDetail"> }) {
  const errorText = useSyncErrorText();
  return (
    <div role="alert" className="flex gap-2 rounded-control bg-negative/10 px-3 py-2 text-sm text-ink">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-negative" />
      <div className="min-w-0">
        <p>{errorText(error.code)}</p>
        {error.technicalDetail && <p className="mt-1 break-words text-xs text-subtle">{error.technicalDetail}</p>}
      </div>
    </div>
  );
}
