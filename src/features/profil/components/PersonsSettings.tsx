import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { InfoTooltip } from "@/components/InfoTooltip";
import { SettingsGroup } from "@/components/SettingsList";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getDb } from "@/db/client";
import { updateAsset } from "@/db/repositories/assets";
import { addPersonAlias, listPersonAliases, removePersonAlias } from "@/db/repositories/personAliases";
import { createPerson, deletePerson, updatePerson } from "@/db/repositories/persons";
import type { Person } from "@/db/types";
import { useAssets } from "@/hooks/useAssets";
import { usePersons } from "@/hooks/usePersons";
import { useRescan } from "@/hooks/useRescan";
import { errorText } from "@/lib/errors";
import { showErrorToast } from "@/lib/errorToast";
import { listCounterparties } from "@/lib/ownAccountDetection";
import { countOwnName, isFullName, suggestOwnNames } from "@/lib/ownTransfers";
import { cn } from "@/lib/utils";
import { SavedInput } from "./SavedInput";
import { TransferSettings } from "./TransferSettings";

/** Wer zum Haushalt gehört und wem welches Konto gehört. */
export function PersonsSettings() {
  const { t } = useTranslation(["profil", "app"]);
  const queryClient = useQueryClient();
  const { data: persons } = usePersons();
  const [newName, setNewName] = useState("");
  const [removing, setRemoving] = useState<Person | null>(null);
  const reload = () => queryClient.invalidateQueries({ queryKey: ["persons"] });

  async function handleAdd() {
    try {
      await createPerson({ name: newName.trim(), role: "adult" });
      setNewName("");
      await reload();
      toast.success(t("persons.added"));
    } catch (e) {
      showErrorToast(t("persons.addError", { error: errorText(e) }));
    }
  }

  async function handleRemove(person: Person) {
    try {
      await deletePerson(person.id);
      await reload();
      toast.success(t("persons.remove"));
    } catch (e) {
      showErrorToast(errorText(e));
    }
  }

  return (
    <div className="space-y-8">
      <SettingsGroup title={t("persons.title")}>
        {(persons ?? []).map((person) => (
          <PersonRow
            key={person.id}
            person={person}
            onUpdate={async (fields) => {
              await updatePerson(person.id, fields);
              await reload();
            }}
            // Eine Person muss bleiben, ihr gehören die Konten.
            onRemove={(persons ?? []).length > 1 ? () => setRemoving(person) : undefined}
          />
        ))}
        <form
          className="flex items-center gap-2 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim()) void handleAdd();
          }}
        >
          <Input aria-label={t("persons.addBtn")} placeholder={t("persons.addBtn")} value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} className="max-w-[240px]" />
          <Button type="submit" variant="outline" disabled={!newName.trim()}>
            <Plus /> {t("persons.addShort")}
          </Button>
        </form>
      </SettingsGroup>
      <TransferSettings />
      <OwnerTable persons={persons ?? []} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("persons.removeTitle", { name: removing?.name ?? "" })}
        description={t("persons.removeText")}
        confirmLabel={t("persons.removeConfirm")}
        cancelLabel={t("app:common.cancel")}
        onConfirm={() => removing && void handleRemove(removing)}
      />
    </div>
  );
}

interface PersonRowProps {
  person: Person;
  onUpdate: (fields: { name?: string; role?: "adult" | "child"; birth_year?: number | null }) => Promise<void>;
  onRemove?: () => void;
}

function PersonRow({ person, onUpdate, onRemove }: PersonRowProps) {
  const { t } = useTranslation("profil");
  const queryClient = useQueryClient();
  const savedYear = person.birth_year ? String(person.birth_year) : "";
  const [year, setYear] = useState(savedYear);
  const [newAlias, setNewAlias] = useState("");
  const { data: aliases } = useQuery({ queryKey: ["person-aliases", person.id], queryFn: () => listPersonAliases(person.id) });
  const reloadAliases = () => queryClient.invalidateQueries({ queryKey: ["person-aliases", person.id] });

  useEffect(() => setYear(savedYear), [savedYear]);

  function saveYear() {
    if (year === savedYear) return;
    const thisYear = new Date().getFullYear();
    const value = Number(year);
    if (year === "") void onUpdate({ birth_year: null });
    else if (value >= 1900 && value <= thisYear) void onUpdate({ birth_year: value });
    else {
      showErrorToast(t("persons.birthYearError", { year: thisYear }));
      setYear(savedYear);
    }
  }

  const { rescan, busy } = useRescan();
  const { data: counterparties } = useQuery({ queryKey: ["counterparties"], queryFn: async () => listCounterparties(await getDb()) });
  const names = [person.name, ...(aliases ?? []).map((a) => a.alias)];
  const known = names.filter(isFullName);
  const matches = (name: string) => countOwnName(name, counterparties ?? []);
  const suggestions = aliases && counterparties ? suggestOwnNames(person.name, names, counterparties) : [];

  async function saveAlias(text: string) {
    const alias = text.trim();
    if (!alias) return;
    if (!isFullName(alias)) return showErrorToast(t("persons.aliasTooShort"));
    setNewAlias("");
    if (names.some((n) => n.toLowerCase() === alias.toLowerCase())) return;
    await addPersonAlias(person.id, alias);
    await reloadAliases();
    await rescan(t("persons.aliasAdded", { alias }));
  }

  return (
    <div className="space-y-3 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <SavedInput value={person.name} className="min-w-0 flex-1 basis-40 font-medium" label={t("persons.name")} onSave={(name) => void onUpdate({ name })} />
        <Select value={person.role} onValueChange={(role: "adult" | "child") => void onUpdate({ role })}>
          <SelectTrigger className="w-[130px]" aria-label={t("persons.roleLabel")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="adult">{t("persons.role.adult")}</SelectItem>
            <SelectItem value="child">{t("persons.role.child")}</SelectItem>
          </SelectContent>
        </Select>
        <Input
          aria-label={t("persons.birthYear")}
          placeholder={t("persons.birthYear")}
          inputMode="numeric"
          maxLength={4}
          value={year}
          className="w-[108px]"
          onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))}
          onBlur={saveYear}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        <InfoTooltip text={t("persons.birthYearInfo")} />
        {onRemove && (
          <Button variant="ghost" size="icon" aria-label={t("persons.removeTitle", { name: person.name })} onClick={onRemove}>
            <Trash2 className="text-subtle" />
          </Button>
        )}
      </div>
      {/* Weitere Schreibweisen, damit Überweisungen an sich selbst auffallen */}
      <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
        <span className="flex items-center gap-1.5">
          {t("persons.aliases")}
          <InfoTooltip text={t("persons.aliasHint")} />
        </span>
        {aliases?.map((alias) => (
          <span key={alias.id} className="inline-flex items-center gap-1.5 rounded-pill bg-fill py-1 pl-2.5 pr-1.5 text-ink">
            {alias.alias}
            <span className="num text-subtle" title={t("persons.matches", { count: matches(alias.alias) })}>
              {matches(alias.alias)}
            </span>
            <button type="button" className="text-subtle hover:text-ink" aria-label={t("persons.aliasRemove", { alias: alias.alias })} onClick={() => void removePersonAlias(alias.id).then(reloadAliases)}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        <Input
          aria-label={t("persons.aliasPlaceholder")}
          value={newAlias}
          disabled={busy}
          onChange={(e) => setNewAlias(e.target.value)}
          onBlur={() => void saveAlias(newAlias)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          placeholder={t("persons.aliasPlaceholder")}
          className="h-7 w-44 text-xs"
        />
        {busy && <Loader2 className="size-3.5 animate-spin" aria-label={t("transfers.checking")} />}
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
          {t("persons.suggestions")}
          {suggestions.map((s) => (
            <button key={s.name} type="button" disabled={busy} className="inline-flex items-center gap-1.5 rounded-pill border border-dashed border-border px-2.5 py-1 text-ink hover:bg-fill" onClick={() => void saveAlias(s.name)}>
              <Plus className="size-3 text-brand" aria-hidden="true" />
              {s.name}
              <span className="num text-subtle">{s.count}</span>
            </button>
          ))}
        </div>
      )}
      {aliases && counterparties && counterparties.length > 0 && (
        <p className={cn("text-xs", known.length === 0 ? "text-warning" : "text-subtle")}>
          {known.length === 0 ? t("persons.fullNameMissing") : t("persons.matches", { count: known.length === 1 ? matches(known[0]) : counterparties.reduce((sum, c) => (known.some((n) => countOwnName(n, [c]) > 0) ? sum + c.count : sum), 0) })}
        </p>
      )}
    </div>
  );
}

function OwnerTable({ persons }: { persons: Person[] }) {
  const { t } = useTranslation("profil");
  const queryClient = useQueryClient();
  const [showHidden, setShowHidden] = useState(false);
  const { data: assets } = useAssets(true);
  const accounts = (assets ?? []).filter((a) => a.kind === "account");
  const shown = accounts.filter((a) => showHidden || a.is_archived !== 1);
  if (accounts.length === 0) return null;

  async function save(id: number, fields: Parameters<typeof updateAsset>[1]) {
    try {
      await updateAsset(id, fields);
      await queryClient.invalidateQueries({ queryKey: ["assets"] });
    } catch (e) {
      showErrorToast(errorText(e));
    }
  }

  function toggleOwner(asset: (typeof accounts)[number], personId: number) {
    const owners = asset.owner_ids.includes(personId) ? asset.owner_ids.filter((id) => id !== personId) : [...asset.owner_ids, personId];
    if (owners.length === 0) showErrorToast(t("persons.minOwnerError"));
    else void save(asset.id, { owner_ids: owners });
  }

  return (
    <SettingsGroup title={t("persons.ownerMatrix")}>
      <div className="overflow-x-auto py-2">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="py-2 pr-3 text-left text-xs font-normal text-subtle">{t("persons.account")}</th>
              {persons.map((p) => (
                <th key={p.id} className="px-3 py-2 text-center text-xs font-normal text-subtle">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((asset) => (
              <tr key={asset.id}>
                <td className="py-1.5 pr-3">
                  <div className="flex items-center gap-2">
                    <SavedInput value={asset.name} className={cn("max-w-[260px]", asset.is_archived === 1 && "text-subtle")} label={t("persons.account")} onSave={(name) => void save(asset.id, { name })} />
                    {asset.is_archived === 1 && (
                      <Button variant="ghost" size="sm" onClick={() => void save(asset.id, { is_archived: 0 })}>
                        {t("persons.unhide")}
                      </Button>
                    )}
                  </div>
                </td>
                {persons.map((person) => (
                  <td key={person.id} className="px-3 py-1.5">
                    <div className="flex justify-center">
                      <Checkbox aria-label={`${asset.name}: ${person.name}`} checked={asset.owner_ids.includes(person.id)} onCheckedChange={() => toggleOwner(asset, person.id)} />
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {accounts.some((a) => a.is_archived === 1) && (
        <label className="flex items-center gap-2.5 py-3 text-sm text-subtle">
          <Switch checked={showHidden} onCheckedChange={setShowHidden} />
          {t("persons.showHidden")}
        </label>
      )}
    </SettingsGroup>
  );
}
