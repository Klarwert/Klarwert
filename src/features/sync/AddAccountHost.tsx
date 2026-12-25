import { useNavigationStore } from "@/stores/navigationStore";
import { useUiStore } from "@/stores/uiStore";
import { AddAccountDialog } from "./AddAccountDialog";

/** „Konto hinzufügen“ geht von überall. Anlegen von Hand übernimmt die Vermögen-Seite. */
export function AddAccountHost() {
  const addAccount = useUiStore((s) => s.addAccount);
  const close = useUiStore((s) => s.closeAddAccount);
  const open = useUiStore((s) => s.openAddAccount);
  const requestOpenCreateAsset = useUiStore((s) => s.requestOpenCreateAsset);
  const navigate = useNavigationStore((s) => s.navigate);
  return (
    <AddAccountDialog
      open={addAccount.open}
      providerId={addAccount.providerId}
      onOpenChange={(next) => (next ? open() : close())}
      onCreateManually={(prefill) => {
        navigate("vermoegen");
        requestOpenCreateAsset(prefill);
      }}
    />
  );
}
