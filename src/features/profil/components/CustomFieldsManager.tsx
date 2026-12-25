import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useCustomFields } from "@/hooks/useCustomFields";
import { updateCustomField, deleteCustomField } from "@/db/repositories/customFields";

export function CustomFieldsManager() {
  const { t } = useTranslation(["profil", "app"]);
  const DATA_TYPE_LABELS = t("customFieldsManager.dataTypes", { returnObjects: true }) as unknown as Record<string, string>;
  const queryClient = useQueryClient();
  const { data: customFields } = useCustomFields();
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; name: string } | null>(null);

  function startEdit(id: number, name: string) {
    setEditId(id);
    setEditName(name);
  }

  async function handleSave() {
    if (!editId) return;
    await updateCustomField(editId, editName.trim());
    setEditId(null);
    void queryClient.invalidateQueries({ queryKey: ["custom-fields"] });
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await deleteCustomField(deleteTarget.id);
    setDeleteTarget(null);
    void queryClient.invalidateQueries({ queryKey: ["custom-fields"] });
  }

  if (!customFields || customFields.length === 0) {
    return <p className="py-4 text-sm text-subtle">{t("customFieldsManager.empty")}</p>;
  }

  return (
    <div className="divide-y divide-border/60">
      {customFields.map((field) => (
        <div key={field.id} className="flex items-center gap-3 py-3">
          {editId === field.id ? (
            <>
              <Input
                className="h-7 flex-1 text-sm"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void handleSave(); if (e.key === "Escape") setEditId(null); }}
                autoFocus
              />
              <Button size="icon" variant="ghost" className="size-7" aria-label={t("app:common.save")} onClick={() => void handleSave()}>
                <Check className="size-4 text-positive" />
              </Button>
              <Button size="icon" variant="ghost" className="size-7" aria-label={t("app:common.cancel")} onClick={() => setEditId(null)}>
                <X className="size-4 text-subtle" />
              </Button>
            </>
          ) : (
            <>
              <div className="flex-1">
                <div className="font-medium text-ink">{field.name}</div>
                <div className="text-xs text-subtle">{t("customFieldsManager.type", { type: DATA_TYPE_LABELS[field.data_type] ?? field.data_type })}</div>
              </div>
              <Button size="icon" variant="ghost" className="size-7" aria-label={`${t("app:common.edit")}: ${field.name}`} onClick={() => startEdit(field.id, field.name)}>
                <Pencil className="size-4" />
              </Button>
              <Button size="icon" variant="ghost" className="size-7" aria-label={t("app:common.delete")} onClick={() => setDeleteTarget(field)}>
                <Trash2 className="size-4 text-negative" />
              </Button>
            </>
          )}
        </div>
      ))}
      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleteTarget(null)}
          title={t("customFieldsManager.deleteTitle", { name: deleteTarget.name })}
          description={t("customFieldsManager.deleteConfirm")}
          confirmLabel={t("app:common.delete")}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  );
}
