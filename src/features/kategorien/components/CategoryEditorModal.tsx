import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segmented } from "@/components/ui/segmented";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { categoryIcon, COLOR_SWATCHES, ICON_CHOICES } from "@/lib/categoryStyle";
import { useCategories } from "@/hooks/useCategories";
import { createCategory, updateCategory, getCategoryAliases, addCategoryAlias, removeCategoryAlias } from "@/db/repositories/categories";
import type { Category, CategoryDirection } from "@/db/types";
import { toast } from "sonner";
import { X, Plus } from "lucide-react";
import { showErrorToast } from "@/lib/errorToast";
import { useTranslation } from "react-i18next";

interface CategoryEditorModalProps {
  open: boolean;
  category: Category | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

export function CategoryEditorModal({ open, category, onOpenChange, onSaved }: CategoryEditorModalProps) {
  const { t } = useTranslation(["kategorien", "app"]);
  const { data: categories } = useCategories();
  const topLevel = (categories ?? []).filter((c) => c.parent_id === null);

  const [level, setLevel] = useState<"parent" | "child">("parent");
  const [direction, setDirection] = useState<CategoryDirection>("ausgabe");
  const [name, setName] = useState("");
  const [color, setColor] = useState(COLOR_SWATCHES[0]);
  const [icon, setIcon] = useState(ICON_CHOICES[0]);
  const [parentId, setParentId] = useState<number | null>(null);
  const [aliases, setAliases] = useState<string[]>([]);
  const [newAlias, setNewAlias] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const isOwnCategory = !!category && category.is_template === 0 && category.is_system === 0;

  useEffect(() => {
    if (!open) return;
    if (category) {
      setLevel(category.parent_id ? "child" : "parent");
      setDirection(category.direction);
      setName(category.name);
      setColor(category.color);
      setIcon(category.icon ?? ICON_CHOICES[0]);
      setParentId(category.parent_id);
      if (category.is_template === 0 && category.is_system === 0) {
        void getCategoryAliases(category.id).then(setAliases);
      } else {
        setAliases([]);
      }
    } else {
      setLevel("parent");
      setDirection("ausgabe");
      setName("");
      setColor(COLOR_SWATCHES[0]);
      setIcon(ICON_CHOICES[0]);
      setParentId(topLevel[0]?.id ?? null);
      setAliases([]);
      setNewAlias("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, category]);

  async function handleSubmit() {
    if (!name.trim()) return;
    if (level === "child" && !parentId) return;
    setSubmitting(true);
    try {
      if (category) {
        await updateCategory(category.id, {
          name: name.trim(),
          color: level === "parent" ? color : undefined,
          icon: level === "parent" ? icon : null,
          parent_id: level === "child" ? parentId : null,
          direction: level === "parent" ? direction : undefined,
        });
      } else {
        await createCategory({
          name: name.trim(),
          color: level === "parent" ? color : (categories?.find((c) => c.id === parentId)?.color ?? color),
          icon: level === "parent" ? icon : null,
          parent_id: level === "child" ? parentId : null,
          direction,
        });
      }
      toast.success(t("app:common.success"));
      onSaved();
      onOpenChange(false);
    } catch (e) {
      showErrorToast(`${t("app:errors.unknownError")}: ${String(e)}`);
    } finally {
      setSubmitting(false);
    }
  }

  const IconPreview = categoryIcon(icon);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{category ? t("categories.edit") : t("categories.add")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {!category && (
            <RadioGroup value={level} onValueChange={(v) => setLevel(v as "parent" | "child")} className="flex gap-4">
              <label className="flex items-center gap-1.5 text-sm">
                <RadioGroupItem value="parent" />
                {t("categories.parent")}
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <RadioGroupItem value="child" />
                {t("categories.addBtn")}
              </label>
            </RadioGroup>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cat-name">{t("categories.name")}</Label>
            <Input id="cat-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </div>

          {level === "child" && (
            <div className="space-y-1.5">
              <Label htmlFor="cat-parent">{t("categories.parent")}</Label>
              <Select
                value={parentId ? String(parentId) : undefined}
                onValueChange={(v) => setParentId(Number(v))}
                disabled={!!category}
              >
                <SelectTrigger id="cat-parent">
                  <SelectValue placeholder={t("categories.parent")} />
                </SelectTrigger>
                <SelectContent>
                  {topLevel.map((c) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {level === "parent" && (
            <>
              <div className="space-y-1.5">
                <Label>{t("categories.direction")}</Label>
                <div>
                  <Segmented
                    label={t("categories.direction")}
                    value={direction}
                    options={[
                      { value: "ausgabe", label: t("categories.expense") },
                      { value: "einnahme", label: t("categories.income") },
                    ]}
                    onChange={setDirection}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>{t("categories.icon")}</Label>
                <div className="grid grid-cols-8 gap-2">
                  {ICON_CHOICES.map((name) => {
                    const Comp = categoryIcon(name);
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setIcon(name)}
                        className={`flex size-8 items-center justify-center rounded-control border ${
                          icon === name ? "border-brand bg-brand/10" : "border-border"
                        }`}
                      >
                        <Comp className="size-4" />
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>{t("categories.color")}</Label>
                <div className="flex flex-wrap gap-2">
                  {COLOR_SWATCHES.map((sw) => (
                    <button
                      key={sw}
                      type="button"
                      onClick={() => setColor(sw)}
                      className="size-7 rounded-full ring-offset-2"
                      style={{ backgroundColor: sw, boxShadow: color === sw ? `0 0 0 2px ${sw}` : undefined }}
                      aria-label={sw}
                    />
                  ))}
                </div>
              </div>
              {IconPreview && (
                <div className="flex items-center gap-2 text-sm text-subtle">
                  {t("rules.preview", { count: ""}).replace(" ( Treffer)", "").replace(" ()", "")}: <IconPreview className="size-4" style={{ color }} /> {name || t("categories.addBtn")}
                </div>
              )}
            </>
          )}
        </div>

        {isOwnCategory && (
          <div className="space-y-2">
            <Label>{t("categories.searchAliases")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {aliases.map((alias) => (
                <span
                  key={alias}
                  className="inline-flex items-center gap-1 rounded-pill border border-border bg-accent px-2 py-0.5 text-xs"
                >
                  {alias}
                  <button
                    type="button"
                    aria-label={`Alias '${alias}' entfernen`}
                    className="text-subtle hover:text-negative"
                    onClick={() => {
                      void (async () => {
                        await removeCategoryAlias(category.id, alias);
                        setAliases((prev) => prev.filter((a) => a !== alias));
                      })();
                    }}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                value={newAlias}
                placeholder={`${t("merchants.addAlias")}...`}
                maxLength={40}
                onChange={(e) => setNewAlias(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newAlias.trim()) {
                    e.preventDefault();
                    const trimmed = newAlias.trim();
                    if (!aliases.includes(trimmed)) {
                      void addCategoryAlias(category.id, trimmed).then(() => {
                        setAliases((prev) => [...prev, trimmed]);
                        setNewAlias("");
                      });
                    }
                  }
                }}
              />
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label={t("merchants.addAlias")}
                disabled={!newAlias.trim() || aliases.includes(newAlias.trim())}
                onClick={() => {
                  void (async () => {
                    const trimmed = newAlias.trim();
                    if (trimmed && !aliases.includes(trimmed)) {
                      await addCategoryAlias(category.id, trimmed);
                      setAliases((prev) => [...prev, trimmed]);
                      setNewAlias("");
                    }
                  })();
                }}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("app:common.cancel")}
          </Button>
          <Button onClick={() => void handleSubmit()} disabled={submitting || !name.trim()}>
            {t("app:common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
