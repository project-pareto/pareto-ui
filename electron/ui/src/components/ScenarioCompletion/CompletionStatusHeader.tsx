import React from 'react';
import {Alert, Box, Button, CircularProgress, Stack, Typography} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import type {Scenario, ScenarioValidationResult} from '../../types';

const VALIDATION_STATES: Record<string, string> = {
  needs_input: 'Scenario inputs need attention.',
  inputs_complete: 'Required inputs are complete.',
  model_built: 'The selected model builds successfully. Feasibility has not been tested.',
  feasible: 'A feasible plan was found with slack variables disabled.',
  infeasible: 'The solver found this scenario infeasible with slack variables disabled.',
  not_determined: 'Feasibility has not been determined.',
  build_failed: 'The selected model could not be built.',
  outdated: 'Inputs changed during the check. Validate the current scenario again.',
};

interface CompletionStatusHeaderProps {
  scenario: Scenario;
  disabled: boolean;
  readiness: ScenarioValidationResult | null;
  error: string | null;
  cellSaveError: string | null;
  busy: boolean;
  pendingCount: number;
  validatingModel: boolean;
  checkingFeasibility: boolean;
  advancing: boolean;
  modelWasChecked: boolean;
  hasValidationErrors: boolean;
  isAIAvailable: boolean;
  isAIRunning: boolean;
  canAdvance: boolean;
  onOpenPeriods: () => void;
  onValidate: (solve: boolean) => void;
  onAskAI: () => void;
  onAdvance: () => void;
}

/** Header action bar and validation status summary rendered inside ScenarioCompletion. */
export function CompletionStatusHeader({
  scenario,
  disabled,
  readiness,
  error,
  cellSaveError,
  busy,
  pendingCount,
  validatingModel,
  checkingFeasibility,
  advancing,
  modelWasChecked,
  hasValidationErrors,
  isAIAvailable,
  isAIRunning,
  canAdvance,
  onOpenPeriods,
  onValidate,
  onAskAI,
  onAdvance,
}: CompletionStatusHeaderProps) {
  return (
    <>
      <Box sx={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap', mb: 1}}>
        <Typography variant="subtitle1" sx={{fontWeight: 600}}>Complete &amp; validate scenario inputs</Typography>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
          <Button size="small" onClick={onOpenPeriods} disabled={busy || pendingCount > 0}>
            Planning periods ({readiness?.periods?.length ?? scenario.data_input?.df_sets?.TimePeriods?.length ?? 0})
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<FactCheckIcon />}
            disabled={busy || pendingCount > 0}
            onClick={() => onValidate(false)}
          >
            {validatingModel && !checkingFeasibility ? 'Validating…' : 'Validate model'}
          </Button>
          {readiness?.valid && readiness.feasibility !== 'feasible' && (
            <Button
              size="small"
              variant="outlined"
              disabled={busy || pendingCount > 0}
              onClick={() => onValidate(true)}
            >
              {checkingFeasibility ? 'Checking feasibility…' : 'Check feasibility'}
            </Button>
          )}
          {isAIAvailable && readiness && readiness.state !== 'outdated' && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<AutoAwesomeIcon />}
              disabled={busy || isAIRunning || pendingCount > 0}
              onClick={onAskAI}
            >
              {hasValidationErrors ? 'Fix with AI' : 'Review with AI'}
            </Button>
          )}
          {canAdvance && (
            <Button
              size="small"
              variant="contained"
              disabled={busy || pendingCount > 0}
              onClick={onAdvance}
              sx={{bgcolor: '#01678f', '&:hover': {bgcolor: '#015272'}}}
            >
              {advancing ? 'Advancing…' : 'Advance to Optimization Setup'}
            </Button>
          )}
        </Stack>
      </Box>
      {disabled ? (
        <Typography variant="body2">Save your edits before checking completion.</Typography>
      ) : validatingModel ? (
        <Alert severity="info" icon={<CircularProgress size={18} />} sx={{mb: 1.5}}>
          Checking the saved scenario…{' '}
          {checkingFeasibility
            ? 'A feasibility solve has a 20-second solver budget.'
            : 'Verifying inputs and building the selected optimization model.'}
        </Alert>
      ) : !readiness && !error ? (
        <CircularProgress size={20} />
      ) : null}
      {error && <Alert severity="error" sx={{mb: 1}}>{error}</Alert>}
      {cellSaveError && <Alert severity="error" sx={{mt: 1, mb: 1}}>{cellSaveError}</Alert>}
      {readiness && !disabled && (
        <>
          {!validatingModel && modelWasChecked && (
            <Box sx={{mb: 1.5}}>
              <Alert severity={readiness.state === 'feasible' ? 'success' : readiness.valid ? 'info' : 'warning'}>
                {VALIDATION_STATES[readiness.state || ''] || 'Review the scenario checks below.'}
              </Alert>
              {readiness.error && <Alert severity="error" sx={{mt: 1}}>{readiness.error}</Alert>}
              <Typography variant="body2" color="text.secondary" sx={{mt: 1}}>
                Input checks: {readiness.error_count || 0} issues, {readiness.warning_count || 0} assumptions to review.{' '}
                Model construction: {readiness.model_check || 'not run'}. Feasibility: {readiness.feasibility || 'not run'}.
              </Typography>
              {readiness.state === 'infeasible' && (
                <Typography variant="body2" sx={{mt: 0.75}}>
                  Review routes, available capacities, period forecasts, storage balances, and fixed decisions. Passing total supply/capacity checks does not prove that water can travel through the network.
                </Typography>
              )}
            </Box>
          )}
          {!modelWasChecked && (
            <Typography variant="body2" sx={{mb: 1}}>
              {readiness.error_count ? `${readiness.error_count} input items need attention.` : 'Required inputs are complete. Use Validate Scenario to build the selected model and check feasibility.'}
              {readiness.warning_count ? ` ${readiness.warning_count} assumptions to review.` : ''}
            </Typography>
          )}
        </>
      )}
    </>
  );
}

/** Sticky bar summarizing pending inline completion edits with Clear and Save actions. */
export function CompletionInlineEditsBar({
  pendingCount,
  savingCells,
  disabled = false,
  hasInvalidDraft,
  onClear,
  onSave,
}: {
  pendingCount: number;
  savingCells: boolean;
  disabled?: boolean;
  hasInvalidDraft: boolean;
  onClear: () => void;
  onSave: () => void;
}) {
  if (pendingCount <= 0) return null;
  return (
    <Box
      sx={{
        position: 'sticky',
        top: 166,
        zIndex: 1,
        mt: 1.5,
        px: 1.5,
        py: 1,
        borderRadius: 1,
        bgcolor: '#eef6fa',
        border: '1px solid #b5d3e0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1.5,
        flexWrap: 'wrap',
      }}
    >
      <Typography variant="body2" sx={{fontWeight: 600, color: '#015272'}}>
        {pendingCount} inline edit{pendingCount === 1 ? '' : 's'} ready to save
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button size="small" color="inherit" disabled={savingCells || disabled} onClick={onClear}>
          Clear
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={savingCells || disabled || hasInvalidDraft}
          onClick={onSave}
          sx={{bgcolor: '#01678f', '&:hover': {bgcolor: '#015272'}}}
        >
          {savingCells ? 'Saving…' : `Save ${pendingCount} edit${pendingCount === 1 ? '' : 's'}`}
        </Button>
      </Stack>
    </Box>
  );
}
