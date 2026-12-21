import React from 'react';
import {Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography} from '@mui/material';
import type {Scenario, ValidationIssue} from '../../types';
import ValidationIssues from '../ScenarioValidationDialog/ValidationIssues';
import {CompletionInlineEditsBar, CompletionStatusHeader} from './CompletionStatusHeader';
import IssueFill from './IssueFill';
import {useScenarioCompletion} from './useScenarioCompletion';

export default function ScenarioCompletion(props: {
  scenario: Scenario;
  disabled: boolean;
  onSelect: (issue: ValidationIssue) => void;
  validateSignal?: number;
  onConsumeValidateSignal?: () => void;
  onAdvance?: () => void;
  syncScenarioData?: () => void;
  onPendingInlineEditsChange?: (hasPending: boolean) => void;
}) {
  const {scenario, disabled, onAdvance} = props;
  const {
    port,
    acceptSavedScenario,
    runScenarioSave,
    isAIAvailable,
    isAIRunning,
    readiness,
    section,
    setSection,
    error,
    periodsOpen,
    setPeriodsOpen,
    periodsError,
    setPeriodsError,
    periodText,
    setPeriodText,
    periods,
    removed,
    saving,
    cellEdits,
    savingCells,
    cellSaveError,
    validatingModel,
    checkingFeasibility,
    advancing,
    selectedSection,
    sectionIssues,
    pendingDraftEntries,
    hasInvalidDraft,
    busy,
    hasValidationErrors,
    modelWasChecked,
    openPeriods,
    selectIssue,
    handleCellEditChange,
    clearCellEdits,
    handleSaveInlineEdits,
    handleRunValidation,
    handleAskAI,
    handleAdvance,
    savePeriods,
  } = useScenarioCompletion(props);

  return <Box sx={{m: 3, p: 2, border: '1px solid #c5d8e0', borderRadius: 1, bgcolor: 'white', textAlign: 'left'}}>
    <CompletionStatusHeader
      scenario={scenario}
      disabled={disabled}
      readiness={readiness}
      error={error}
      cellSaveError={cellSaveError}
      busy={busy}
      pendingCount={pendingDraftEntries.length}
      validatingModel={validatingModel}
      checkingFeasibility={checkingFeasibility}
      advancing={advancing}
      modelWasChecked={modelWasChecked}
      hasValidationErrors={hasValidationErrors}
      isAIAvailable={isAIAvailable}
      isAIRunning={isAIRunning}
      canAdvance={Boolean(!error && readiness?.valid && readiness.model_check === 'passed' && readiness.state !== 'outdated' && onAdvance)}
      onOpenPeriods={openPeriods}
      onValidate={solve => void handleRunValidation(solve)}
      onAskAI={handleAskAI}
      onAdvance={() => void handleAdvance()}
    />
    {readiness && !disabled && <>
      <Box sx={{display: 'flex', gap: 1, flexWrap: 'wrap'}}>
        {(readiness.sections || []).map(item => <Chip key={item.id}
          label={`${item.title} · ${item.error_count || item.warning_count || 'complete'}`}
          color={item.error_count ? 'error' : item.warning_count ? 'warning' : 'success'}
          variant={section === item.id ? 'filled' : 'outlined'}
          onClick={() => setSection(section === item.id ? null : item.id)} />)}
      </Box>
      <CompletionInlineEditsBar
        pendingCount={pendingDraftEntries.length}
        savingCells={savingCells}
        disabled={busy}
        hasInvalidDraft={hasInvalidDraft}
        onClear={clearCellEdits}
        onSave={() => void handleSaveInlineEdits()}
      />
      {section && <>
        {!!selectedSection?.fillable_count && readiness.revision && <IssueFill key={`${scenario.id}-${section}`}
          port={port} scenarioId={scenario.id} revision={readiness.revision} section={section}
          title={selectedSection.title} count={selectedSection.fillable_count} disabled={busy || pendingDraftEntries.length > 0}
          onSaved={acceptSavedScenario}
          onRunSave={runScenarioSave ? work => runScenarioSave(scenario.id, work) : undefined} />}
        {sectionIssues.length === 0 ? (
          <Typography variant="body2" color="success.main" sx={{mt: 1.5}}>
            All items in {selectedSection?.title || 'this section'} are complete.
          </Typography>
        ) : (
          <ValidationIssues
            issues={sectionIssues}
            onSelect={selectIssue}
            cellEdits={cellEdits}
            onCellEditChange={handleCellEditChange}
            onSubmitCellEdits={() => void handleSaveInlineEdits()}
            unitsByTable={scenario.data_input?.display_units}
            editingDisabled={busy}
          />
        )}
      </>}
      {readiness.truncated && <Typography variant="caption">Showing the first issues. Completion counts include all checked inputs.</Typography>}
    </>}
    <Dialog open={periodsOpen} onClose={() => { if (!saving) { setPeriodsError(null); setPeriodsOpen(false); } }} fullWidth maxWidth="sm">
      <DialogTitle>Planning periods</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{mb: 2}}>Each period represents one {readiness?.units?.['decision period'] || 'week'}. Forecast rates use {readiness?.units?.volume || 'bbl'}/{readiness?.units?.time || 'day'}.</Typography>
        <TextField fullWidth multiline minRows={5} maxRows={10} label="Periods in chronological order" value={periodText}
          onChange={event => setPeriodText(event.target.value)} helperText="Separate names with commas or new lines, for example T01, T02, T03. Values stay with matching period names." />
        <Typography variant="body2" sx={{mt: 1}}>{periods.length} periods. New forecast cells will be blank.</Typography>
        {!!removed.length && <Alert severity="warning" sx={{mt: 1}}>Applying this change removes forecast values for: {removed.join(', ')}.</Alert>}
        {periodsError && <Alert severity="error" sx={{mt: 1}}>{periodsError}</Alert>}
      </DialogContent>
      <DialogActions><Button disabled={saving} onClick={() => { setPeriodsError(null); setPeriodsOpen(false); }}>Cancel</Button>
        <Button disabled={busy || !periods.length || new Set(periods).size !== periods.length} variant="contained" onClick={savePeriods}>{saving ? 'Saving…' : 'Apply planning periods'}</Button></DialogActions>
    </Dialog>
  </Box>;
}
