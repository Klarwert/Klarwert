import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { StepDots } from "@/components/StepDots";
import { formatEur } from "@/lib/money";
import { FileSelectionStep } from "./components/FileSelectionStep";
import { HeaderConfirmStep } from "./components/HeaderConfirmStep";
import { MappingStep } from "./components/MappingStep";
import { AccountMappingStep } from "./components/AccountMappingStep";
import { PreviewStep } from "./components/PreviewStep";
import { ProgressStep } from "./components/ProgressStep";
import { ResultStep } from "./components/ResultStep";
import { useImportWizard, STEP_DOT_INDEX } from "./hooks/useImportWizard";

export interface ImportWizardProps {
  open: boolean;
  assetId: number;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
  forceMappingMode?: boolean;
}

export function ImportWizard({ open, assetId, onOpenChange, onCompleted, forceMappingMode }: ImportWizardProps) {
  const wizard = useImportWizard({
    open,
    assetId,
    onOpenChange,
    onCompleted,
    forceMappingMode,
  });

  const {
    t,
    CORE_ROLE_OPTIONS,
    EXTRA_ROLE_LABELS,
    step,
    setStep,
    selectedAssetId,
    setSelectedAssetId,
    file,
    rawGrid,
    rawPreviewLines,
    headerRowIndex,
    parsedFile,
    balanceHint,
    fileError,
    dragOver,
    setDragOver,
    matchedProfileName,
    roleByColumn,
    setRoleByColumn,
    dataTypeByColumn,
    setDataTypeByColumn,
    setHasManuallyEditedMapping,
    mode,
    setMode,
    balanceInput,
    setBalanceInput,
    balanceUnknown,
    setBalanceUnknown,
    isFirstImport,
    result,
    multiResult,
    useMultiAccount,
    accountMapDraft,
    setAccountMapDraft,
    newAccountNames,
    setNewAccountNames,
    savingAccountMapping,
    pendingAmountChanges,
    setPendingAmountChanges,
    progressPhase,
    progressDone,
    progressTotal,
    accountAssets,
    roleToIndex,
    accountLabels,
    previewRows,
    autoDetectDataType,
    applyMappingForHeaders,
    handleFileSelected,
    handleContinueFromStep1,
    handleSelectHeaderRow,
    mappingComplete,
    mappingReason,
    handleContinueFromStep2,
    accountMappingComplete,
    handleContinueFromAccountMapping,
    handleRunImport,
    executeImport,
    handleClose,
  } = wizard;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[90vh] w-[95vw] max-w-none flex-col p-0">
        <DialogHeader className="shrink-0 border-b border-border px-6 py-4">
          <DialogTitle>{t("import.title")}</DialogTitle>
          <div className="flex justify-center pt-2">
            <StepDots total={5} current={STEP_DOT_INDEX[step]} variant="current" />
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {step === "file" && (
            <FileSelectionStep
              accountAssets={accountAssets}
              selectedAssetId={selectedAssetId}
              setSelectedAssetId={setSelectedAssetId}
              dragOver={dragOver}
              setDragOver={setDragOver}
              file={file}
              fileError={fileError}
              parsedFile={parsedFile}
              onFileSelected={(f) => { void handleFileSelected(f); }}
            />
          )}

          {step === "headerConfirm" && (
            <HeaderConfirmStep
              rawPreviewLines={rawPreviewLines}
              onSelectHeaderRow={(idx) => void handleSelectHeaderRow(idx)}
            />
          )}

          {step === "mapping" && parsedFile && (
            <MappingStep
              parsedFile={parsedFile}
              rawGrid={rawGrid}
              headerRowIndex={headerRowIndex}
              matchedProfileName={matchedProfileName}
              roleByColumn={roleByColumn}
              setRoleByColumn={setRoleByColumn}
              dataTypeByColumn={dataTypeByColumn}
              setDataTypeByColumn={setDataTypeByColumn}
              setHasManuallyEditedMapping={setHasManuallyEditedMapping}
              autoDetectDataType={autoDetectDataType}
              applyMappingForHeaders={applyMappingForHeaders}
              accountLabels={accountLabels}
              mappingComplete={mappingComplete}
              coreRoleOptions={CORE_ROLE_OPTIONS}
              extraRoleLabels={EXTRA_ROLE_LABELS}
            />
          )}

          {step === "accountMapping" && (
            <AccountMappingStep
              accountLabels={accountLabels}
              accountMapDraft={accountMapDraft}
              setAccountMapDraft={setAccountMapDraft}
              accountAssets={accountAssets}
              newAccountNames={newAccountNames}
              setNewAccountNames={setNewAccountNames}
            />
          )}

          {step === "preview" && parsedFile && (
            <PreviewStep
              matchedProfileName={matchedProfileName}
              roleByColumn={roleByColumn}
              setStep={setStep}
              previewRows={previewRows}
              useMultiAccount={useMultiAccount}
              accountLabels={accountLabels}
              parsedFile={parsedFile}
              roleToIndex={roleToIndex}
              accountMapDraft={accountMapDraft}
              accountAssets={accountAssets}
              mode={mode}
              setMode={setMode}
              isFirstImport={isFirstImport}
              balanceInput={balanceInput}
              setBalanceInput={setBalanceInput}
              balanceUnknown={balanceUnknown}
              setBalanceUnknown={setBalanceUnknown}
              balanceHint={balanceHint}
            />
          )}

          {step === "progress" && (
            <ProgressStep
              parsedFile={parsedFile}
              matchedProfileName={matchedProfileName}
              useMultiAccount={useMultiAccount}
              accountMapDraft={accountMapDraft}
              progressPhase={progressPhase}
              progressDone={progressDone}
              progressTotal={progressTotal}
            />
          )}

          {step === "result" && (
            <ResultStep
              t={t}
              result={result}
              multiResult={multiResult}
              accountAssets={accountAssets}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-6 py-4">
          {step === "file" && (
            <>
              {!rawGrid && <span className="text-xs text-slate">Bitte zuerst eine Datei auswählen.</span>}
              <Button onClick={() => void handleContinueFromStep1()} disabled={!rawGrid}>
                Weiter
              </Button>
            </>
          )}
          {step === "mapping" && (
            <>
              {mappingReason() && <span className="text-xs text-brick">{mappingReason()}</span>}
              <Button onClick={() => void handleContinueFromStep2()} disabled={!!mappingReason()}>
                Weiter
              </Button>
            </>
          )}
          {step === "accountMapping" && (
            <>
              {!accountMappingComplete() && (
                <span className="text-xs text-brick">Bitte jeden Wert einem Konto zuordnen.</span>
              )}
              <Button
                onClick={() => void handleContinueFromAccountMapping()}
                disabled={!accountMappingComplete() || savingAccountMapping}
              >
                Weiter
              </Button>
            </>
          )}
          {step === "preview" && (
            <Button
              onClick={() => void handleRunImport()}
              disabled={!useMultiAccount && isFirstImport && !balanceUnknown && !balanceInput.trim()}
            >
              Import starten
            </Button>
          )}
          {step === "result" && (result?.status === "failed" || multiResult?.status === "failed") && (
            <>
              <Button variant="ghost" onClick={handleClose}>
                Schließen
              </Button>
              <Button onClick={() => setStep("file")}>{t("import.file.otherFile")}</Button>
            </>
          )}
          {step === "result" && (result?.status === "success" || multiResult?.status === "success") && (
            <Button onClick={handleClose}>{t("import.result.done")}</Button>
          )}
        </div>
      </DialogContent>

      <Dialog open={!!pendingAmountChanges} onOpenChange={(open) => !open && setPendingAmountChanges(null)}>
        <DialogContent className="max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{t("import.result.amountsChanged")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate">
            {pendingAmountChanges?.length}{" "}
            {pendingAmountChanges?.length === 1 ? "Buchung hat" : "Buchungen haben"} sich seit dem letzten Import im
            Betrag geändert. Verwendungszweck/Empfänger werden in jedem Fall aktualisiert – wie soll mit dem
            geänderten Betrag umgegangen werden?
          </p>
          <ul className="max-h-[240px] space-y-1.5 overflow-y-auto rounded-klein border border-border p-2 text-sm">
            {pendingAmountChanges?.map((c) => (
              <li key={c.external_id} className="flex items-center justify-between gap-3">
                <span className="truncate text-charcoal">{c.counterparty}</span>
                <span className="num shrink-0 text-slate">
                  {formatEur(c.oldAmountCents)} → {formatEur(c.newAmountCents)}
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="ghost" onClick={() => void executeImport(false)}>
              Alten Betrag beibehalten
            </Button>
            <Button onClick={() => void executeImport(true)}>{t("import.result.acceptNewAmount")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
