import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { getDb } from "@/db/client";
import { createAsset } from "@/db/repositories/assets";
import { getSyncedAssets } from "@/db/repositories/bankConnections";
import { saveImportFile, type ImportFileKey } from "@/db/repositories/importFiles";
import {
  createImportProfile,
  listAccountMapForProfile,
  setAccountMapping,
  updateImportProfile,
} from "@/db/repositories/importProfiles";
import { getAnchor } from "@/db/repositories/valueHistory";
import type { AccountType, ImportMode } from "@/db/types";
import { useAssets } from "@/hooks/useAssets";
import { usePersons } from "@/hooks/usePersons";
import { showErrorToast } from "@/lib/errorToast";
import type { ColumnRole } from "@/lib/import/bankProfiles";
import { isDepotFile } from "@/lib/import/depotCsv";
import { computeHeaderFingerprint } from "@/lib/import/fingerprint";
import { amountsAreInverted, describeSource, isUsable, readFormat, toRoleIndex, type FileFormat, type FileRole } from "@/lib/import/fileFormat";
import { detectHeaderRowIndex, parseRawGrid, type RawGridResult } from "@/lib/import/parseFile";
import {
  detectAmountChanges,
  detectAmountChangesMultiAccount,
  detectBankAccountLabels,
  parseRows,
  runImport,
  runMultiAccountImport,
  type AmountChange,
  type MultiAccountImportResult,
  type RunImportResult,
} from "@/lib/import/runImport";
import { FileTooLargeError } from "@/lib/import/workbookLimits";
import { suggestAccountName } from "@/lib/accountNames";
import { ownIbansOf, suggestAccount } from "@/lib/import/autoImport";
import { formatAmountInputOnBlur, parseAmountToCents } from "@/lib/money";
import { ibansIn, saveOwnIban } from "@/lib/ownIban";

export type WizardStep = "file" | "header" | "columns" | "accounts" | "preview" | "progress" | "result";
export type AccountChoice = number | "new" | "skip";
/** Kontoarten, für die es Kontoauszüge gibt */
export const NEW_ACCOUNT_TYPES = ["giro", "tagesgeld", "kreditkarte"] as const satisfies AccountType[];

export interface NewAccount {
  /** null = Vorschlag aus Anbieter und Kontoart */
  name: string | null;
  type: (typeof NEW_ACCOUNT_TYPES)[number];
}

export interface ImportWizardOptions {
  /** null = Die Buchungen kommen in ein neues Konto. */
  assetId: number | null;
  newAccount?: NewAccount;
  /** Name des Anbieters, für den Vorschlag „DKB Giro“ */
  provider?: string;
  onCompleted: () => void;
  onClose: () => void;
  /** Nur die Zuordnung der Spalten ändern, nichts importieren */
  editFormatOnly?: boolean;
  /** Herkunft im Verlauf, wenn die Datei aus dem Importordner stammt */
  fileKey?: ImportFileKey;
}

export function useImportWizard({ assetId, newAccount, provider, onCompleted, onClose, editFormatOnly = false, fileKey }: ImportWizardOptions) {
  const { t } = useTranslation("app");
  const { data: assets } = useAssets(false);
  const { data: persons } = usePersons();
  const accounts = useMemo(() => assets?.filter((a) => a.kind === "account" && a.account_type !== "depot") ?? [], [assets]);

  const [step, setStep] = useState<WizardStep>("file");
  const [targetId, setTargetId] = useState<number | "new">(assetId ?? "new");
  const [choice, setCreated] = useState<NewAccount>(newAccount ?? { name: null, type: "giro" });
  const [filename, setFilename] = useState("");
  const [chosenKey, setChosenKey] = useState<ImportFileKey | null>(null);
  const [grid, setGrid] = useState<RawGridResult | null>(null);
  const [format, setFormat] = useState<FileFormat | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const taken = useMemo(() => assets?.map((a) => a.name) ?? [], [assets]);
  const providerName = provider ?? format?.profileName ?? "";
  const created = { ...choice, name: choice.name ?? suggestAccountName(providerName, choice.type, taken) };

  const [mode, setMode] = useState<ImportMode>("upsert");
  const [balance, setBalance] = useState("");
  const [balanceUnknown, setBalanceUnknown] = useState(false);
  const [invertChoice, setInvertChoice] = useState<boolean | null>(null);
  const [accountChoices, setAccountChoices] = useState<Record<string, AccountChoice>>({});
  const [newNames, setNewNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const [amountChanges, setAmountChanges] = useState<AmountChange[] | null>(null);
  const [progress, setProgress] = useState<{ phase: "reading" | "saving" | "pipeline" | "finalizing"; done: number; total: number } | null>(null);
  const [result, setResult] = useState<RunImportResult | MultiAccountImportResult | null>(null);

  const { data: hasBalance } = useQuery({
    queryKey: ["asset-anchor", targetId],
    queryFn: async () => targetId !== "new" && (await getAnchor(targetId)) !== null,
  });
  const { data: syncedAssets } = useQuery({ queryKey: ["synced-assets"], queryFn: getSyncedAssets });

  const roleToIndex = useMemo(() => toRoleIndex(format?.roles ?? {}), [format]);
  const labels = useMemo(() => (format ? detectBankAccountLabels(format.file.rows, roleToIndex) : []), [format, roleToIndex]);
  const isMultiAccount = labels.length > 1;

  const isCreditCard = targetId === "new" ? created.type === "kreditkarte" : accounts.find((a) => a.id === targetId)?.account_type === "kreditkarte";
  const suggestsInverted = useMemo(() => format !== null && amountsAreInverted(format, isCreditCard && !isMultiAccount), [format, isCreditCard, isMultiAccount]);
  const invertAmounts = invertChoice ?? suggestsInverted;

  const source = format && { ...describeSource(format, filename, invertAmounts), mode };

  const preview = useMemo(
    () => (source && step === "preview" ? parseRows({ ...source, assetId: 0, currentBalanceInput: null }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [format, invertAmounts, step],
  );

  async function applyHeaderRow(raw: RawGridResult, headerRow: number, name = filename) {
    const next = await readFormat(raw, headerRow);
    if (next.file.rows.length === 0) {
      setStep("file");
      setFileError(t("import.file.errorEmpty"));
      return;
    }
    if (assetId === null && !newAccount) setTargetId((await suggestAccount(name, raw.grid, next)) ?? "new");
    setFormat(next);
    setInvertChoice(null);
    if (next.balanceHint) setBalance(formatAmountInputOnBlur(String(next.balanceHint.cents / 100).replace(".", ",")));
    if (next.certain && !editFormatOnly) await confirmFormat(next);
    else setStep("columns");
  }

  async function selectFile(file: File) {
    setFileError(null);
    setFormat(null);
    if (!/\.(csv|xlsx|txt)$/i.test(file.name)) {
      setFileError(t(/\.pdf$/i.test(file.name) ? "import.file.errorPdf" : "import.file.errorFormat"));
      return;
    }
    setFilename(file.name);
    setChosenKey(fileKey?.name === file.name ? fileKey : { folder: "manual", name: file.name, size: file.size, modifiedMs: file.lastModified });
    try {
      const raw = await parseRawGrid(file);
      if (isDepotFile(raw.grid)) {
        setFileError(t("import.file.errorDepot"));
        return;
      }
      setGrid(raw);
      const headerRow = detectHeaderRowIndex(raw.grid);
      if (headerRow === null) setStep("header");
      else await applyHeaderRow(raw, headerRow, file.name);
    } catch (e) {
      setFileError(e instanceof FileTooLargeError ? t("import.file.errorSize") : t("import.file.errorRead", { error: e instanceof Error ? e.message : String(e) }));
    }
  }

  function setRole(column: number, role: FileRole) {
    if (!format) return;
    const roles = { ...format.roles };
    // Jede Angabe gibt es nur einmal: Die Spalte, die sie bisher hatte, wird zum Zusatzfeld.
    if (role !== "keep" && role !== "ignore") for (const key of Object.keys(roles)) if (roles[Number(key)] === role) roles[Number(key)] = "keep";
    roles[column] = role;
    setFormat({ ...format, roles, edited: true });
  }

  /** Merkt sich die Zuordnung nur, wenn sie nicht ohnehin von selbst erkannt wird. */
  async function saveFormat(current: FileFormat, needsProfile: boolean): Promise<number | null> {
    const columnMap: Partial<Record<ColumnRole, string>> = {};
    for (const [role, index] of Object.entries(toRoleIndex(current.roles))) columnMap[role as ColumnRole] = current.file.headers[index];
    const values = {
      column_map_json: JSON.stringify(columnMap),
      encoding: current.file.detected.encoding,
      date_format: current.file.detected.dateFormat,
      decimal_format: current.file.detected.decimalFormat,
    };
    if (current.profileId !== null) {
      // Eine mitgelieferte Vorlage gilt nur dann als verändert, wenn jemand sie wirklich geändert hat.
      if (current.edited || editFormatOnly) {
        await updateImportProfile(current.profileId, { ...values, delimiter: current.file.detected.delimiter ?? undefined, locally_modified: true });
      }
      return current.profileId;
    }
    if (current.certain && !current.edited && !needsProfile && !editFormatOnly) return null;
    const account = targetId === "new" ? created.name : accounts.find((a) => a.id === targetId)?.name;
    return createImportProfile({
      ...values,
      name: t("import.columns.ownFormat", { name: account?.trim() || filename }),
      is_builtin: false,
      header_fingerprint: computeHeaderFingerprint(current.file.headers),
      delimiter: current.file.detected.delimiter ?? ";",
      import_all_columns: Object.values(current.roles).includes("keep"),
    });
  }

  async function confirmFormat(current: FileFormat) {
    const found = detectBankAccountLabels(current.file.rows, toRoleIndex(current.roles));
    const profileId = await saveFormat(current, found.length > 1);
    if (editFormatOnly) {
      toast.success(t("import.columns.saved"));
      onCompleted();
      onClose();
      return;
    }
    setFormat({ ...current, profileId, edited: false });
    if (found.length > 1 && profileId !== null) {
      const known = await listAccountMapForProfile(profileId);
      const choices: Record<string, AccountChoice> = {};
      for (const label of found) {
        const sameName = accounts.find((a) => a.name.trim().toLowerCase() === label.toLowerCase());
        choices[label] = known.find((m) => m.source_value === label)?.asset_id ?? sameName?.id ?? "new";
      }
      setAccountChoices(choices);
      const names: Record<string, string> = {};
      // Eine nackte IBAN sagt niemandem etwas, ein richtiger Kontoname aus der Datei schon.
      for (const label of found) names[label] = ibansIn([label]).length > 0 ? suggestAccountName(providerName, "giro", [...taken, ...Object.values(names)]) : label;
      setNewNames(names);
      setStep("accounts");
    } else setStep("preview");
  }

  const newAccountInput = (name: string, type: NewAccount["type"], iban: string | null) => ({
    name: name.trim(),
    iban,
    kind: "account" as const,
    account_type: type,
    owner_ids: persons?.[0] ? [persons[0].id] : [],
  });

  async function confirmAccounts() {
    if (!format?.profileId) return;
    const choices = { ...accountChoices };
    for (const label of labels) {
      let choice = choices[label];
      if (choice === "new") {
        choice = await createAsset(newAccountInput(newNames[label], "giro", ibansIn([label])[0] ?? null));
        choices[label] = choice;
        setAccountChoices({ ...choices });
      }
      if (typeof choice === "number") await setAccountMapping(format.profileId, label, choice);
    }
    await updateImportProfile(format.profileId, { account_column_index: roleToIndex.bank_account_label });
    setStep("preview");
  }

  const accountMap = Object.fromEntries(Object.entries(accountChoices).filter((e): e is [string, number] => typeof e[1] === "number"));
  const multiAccount = { accountColumnIndex: roleToIndex.bank_account_label ?? -1, accountMap };

  /** Weicht der Betrag einer bekannten Buchung ab, wird erst gefragt. */
  async function start() {
    if (!source) return;
    if (mode === "upsert" && (isMultiAccount || targetId !== "new")) {
      const changes =
        isMultiAccount && source.profileId !== null
          ? await detectAmountChangesMultiAccount({ ...source, ...multiAccount, profileId: source.profileId })
          : await detectAmountChanges(Number(targetId), preview?.parsed ?? []);
      if (changes.length > 0) {
        setAmountChanges(changes);
        return;
      }
    }
    await runNow(true);
  }

  /** Für den Verlauf, und damit die nächste Datei dieser Art ihr Konto von selbst findet. */
  async function remember(asset: number | null, rowsNew: number, rowsKnown: number) {
    if (!chosenKey || !format) return;
    await saveImportFile(chosenKey, {
      status: "imported", reason: null, kind: "account", signature: computeHeaderFingerprint(format.file.headers), assetId: asset, cashAssetId: null, rowsNew, rowsKnown,
    });
  }

  async function runNow(applyAmountChanges: boolean) {
    if (!source) return;
    setAmountChanges(null);
    setStep("progress");
    const options = { applyAmountChanges, onProgress: (phase: "reading" | "saving" | "pipeline" | "finalizing", done: number, total: number) => setProgress({ phase, done, total }) };
    if (isMultiAccount && source.profileId !== null) {
      const outcome = await runMultiAccountImport({ ...source, ...multiAccount, ...options, profileId: source.profileId });
      setResult(outcome);
      const sum = (pick: (a: (typeof outcome.perAccount)[number]) => number) => outcome.perAccount.reduce((total, a) => total + pick(a), 0);
      if (outcome.status === "success") await remember(outcome.perAccount[0]?.assetId ?? null, sum((a) => a.rowsNew), sum((a) => a.rowsSkipped + a.rowsUpdated));
    } else {
      let id = targetId;
      if (id === "new") {
        id = await createAsset(newAccountInput(created.name, created.type, null));
        setTargetId(id);
      }
      // Mehr als eine IBAN wäre geraten, dann lieber keine.
      const ibans = grid && format ? ownIbansOf(filename, grid.grid, format) : [];
      if (ibans.length === 1) await saveOwnIban(await getDb(), id, ibans[0]);
      const currentBalanceInput = balanceUnknown || !balance.trim() ? null : parseAmountToCents(balance);
      const outcome = await runImport({ ...source, ...options, assetId: id, currentBalanceInput });
      setResult(outcome);
      if (outcome.status === "success") await remember(id, outcome.rowsNew, outcome.rowsSkipped + outcome.rowsUpdated);
    }
    setStep("result");
    onCompleted();
  }

  /** Zeigt Fehler an, statt sie zu verschlucken, und sperrt währenddessen die Knöpfe. */
  const guarded = (action: () => Promise<void>) => () => {
    setBusy(true);
    action()
      .catch((e: unknown) => {
        showErrorToast(e instanceof Error ? e : String(e));
        setStep((current) => (current === "progress" ? "preview" : current));
      })
      .finally(() => setBusy(false));
  };

  const isFirstImport = !hasBalance;
  const isBalanceValid = (() => {
    if (balanceUnknown) return true;
    if (!balance.trim()) return !isFirstImport;
    try {
      parseAmountToCents(balance);
      return true;
    } catch {
      return false;
    }
  })();

  return {
    t, step, setStep, busy, accounts,
    targetId, setTargetId, created, setCreated,
    grid, format, fileError, setRole, labels, isMultiAccount,
    accountChoices, setAccountChoices, newNames, setNewNames,
    mode, setMode, balance, setBalance, balanceUnknown, setBalanceUnknown, isFirstImport,
    invertAmounts, setInvertAmounts: setInvertChoice, showsInvert: isCreditCard || suggestsInverted,
    /** Bei verbundenen Konten würde „ersetzen“ auch die abgerufenen Buchungen löschen. */
    canReplace: !isMultiAccount && !isFirstImport && targetId !== "new" && syncedAssets !== undefined && !syncedAssets.has(targetId),
    preview, progress, result, amountChanges, setAmountChanges,
    canConfirmColumns: isUsable(roleToIndex),
    canConfirmAccounts: labels.some((l) => accountChoices[l] !== "skip") && labels.every((l) => accountChoices[l] !== "new" || !!newNames[l]?.trim()),
    canStart: isMultiAccount || (isBalanceValid && (targetId !== "new" || created.name.trim() !== "")),
    selectFile: (file: File) => guarded(() => selectFile(file))(),
    selectHeaderRow: (row: number) => grid && guarded(() => applyHeaderRow(grid, row))(),
    confirmColumns: guarded(async () => {
      if (format) await confirmFormat(format);
    }),
    confirmAccounts: guarded(confirmAccounts),
    start: guarded(start),
    runNow: (applyAmountChanges: boolean) => guarded(() => runNow(applyAmountChanges))(),
  };
}

export type ImportWizardState = ReturnType<typeof useImportWizard>;
