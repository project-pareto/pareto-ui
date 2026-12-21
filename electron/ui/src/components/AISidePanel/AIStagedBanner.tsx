import React from 'react';
import { Alert, Button, Stack } from '@mui/material';
import FilterListIcon from '@mui/icons-material/FilterList';
import type { ScenarioAIDiff, TableAIDiff } from '../../utils/aiStaging';

interface AIStagedBannerProps {
  variant?: 'table' | 'pending';
  aiDiff?: ScenarioAIDiff;
  activeTableAIDiff?: TableAIDiff;
  category?: string | null;
  showChangedRowsOnly?: boolean;
  onToggleShowChangedRowsOnly?: () => void;
  showOpenPanel?: boolean;
  onOpenPanel?: () => void;
  onDiscard?: () => void;
  onApply?: () => void | Promise<void>;
  isApplying?: boolean;
  isAIRunning?: boolean;
  isSaving?: boolean;
  isBusy?: boolean;
  edited?: boolean;
}

export default function AIStagedBanner({
  variant = 'table',
  aiDiff,
  activeTableAIDiff,
  category,
  showChangedRowsOnly = false,
  onToggleShowChangedRowsOnly,
  showOpenPanel = false,
  onOpenPanel,
  onDiscard,
  onApply,
  isApplying = false,
  isAIRunning = false,
  isSaving = false,
  isBusy = false,
  edited = false,
}: AIStagedBannerProps): JSX.Element | null {
  if (!aiDiff?.hasStagedChanges) return null;

  const totalChangedTables = aiDiff.totalChangedTables || 0;
  const totalChangedSets = aiDiff.changedSets?.length || 0;
  const cellCount = activeTableAIDiff?.changedCellCount || 0;
  const changedRowCount = activeTableAIDiff?.changedRowCount || 0;
  const deletedRowCount = activeTableAIDiff?.deletedRowCount || 0;
  const droppedColCount = activeTableAIDiff?.droppedColumns?.length || 0;
  const isTabularCategory =
    category !== 'Plots' && category !== 'Network Diagram' && category !== 'Input Summary';
  const removalSummaryParts = [
    deletedRowCount > 0 ? `${deletedRowCount} row${deletedRowCount === 1 ? '' : 's'} removed` : '',
    droppedColCount > 0 ? `${droppedColCount} column${droppedColCount === 1 ? '' : 's'} removed` : '',
  ].filter(Boolean);
  const removalSummary = removalSummaryParts.length > 0 ? ` (${removalSummaryParts.join(', ')})` : '';

  return (
    <Alert
      severity="info"
      sx={{ mx: 3, mt: 2, mb: 0, textAlign: 'left', alignItems: 'center' }}
      action={
        <Stack direction="row" spacing={1}>
          {variant === 'table' &&
            onToggleShowChangedRowsOnly &&
            isTabularCategory &&
            !activeTableAIDiff?.nonTabular &&
            changedRowCount > 0 && (
              <Button
                size="small"
                variant={showChangedRowsOnly ? 'contained' : 'outlined'}
                aria-pressed={showChangedRowsOnly}
                startIcon={<FilterListIcon fontSize="small" />}
                onClick={onToggleShowChangedRowsOnly}
                sx={
                  showChangedRowsOnly
                    ? { backgroundColor: '#0b89b9', '&:hover': { backgroundColor: '#01678f' }, textTransform: 'none' }
                    : { borderColor: '#01678f', color: '#015272', textTransform: 'none' }
                }
              >
                {showChangedRowsOnly
                  ? `Showing changed rows (${changedRowCount})`
                  : `Show changed rows only (${changedRowCount})`}
              </Button>
            )}
          {showOpenPanel && onOpenPanel && (
            <Button size="small" color="inherit" onClick={onOpenPanel}>
              Open AI Panel
            </Button>
          )}
          {onDiscard && (
            <Button
              size="small"
              color="inherit"
              disabled={isApplying || isAIRunning || isBusy}
              onClick={onDiscard}
            >
              Discard
            </Button>
          )}
          {onApply && (
            <Button
              size="small"
              variant="contained"
              disabled={isApplying || isAIRunning || isSaving || isBusy || edited}
              onClick={() => void onApply()}
              sx={{ backgroundColor: '#01678f', '&:hover': { backgroundColor: '#015272' } }}
            >
              {isApplying ? 'Saving…' : 'Apply AI Changes'}
            </Button>
          )}
        </Stack>
      }
    >
      {variant === 'pending' ? (
        <>
          Staged AI edits are pending ({totalChangedTables} table{totalChangedTables === 1 ? '' : 's'}
          {totalChangedSets > 0 ? `, ${totalChangedSets} set${totalChangedSets === 1 ? '' : 's'}` : ''}).
          Apply or discard them before running validation or optimization.
        </>
      ) : cellCount > 0 ? (
        `${cellCount} AI-proposed cell change${cellCount === 1 ? '' : 's'} highlighted below${removalSummary} (hover any highlighted cell to compare saved vs staged, or double-click to tweak before applying).`
      ) : removalSummaryParts.length > 0 ? (
        `Staged AI edits removed ${removalSummaryParts.join(' and ')} in this table.`
      ) : totalChangedTables === 0 && totalChangedSets > 0 ? (
        `Staged AI set changes are ready across ${totalChangedSets} set${totalChangedSets === 1 ? '' : 's'}. Apply or discard them in the AI panel before editing tables.`
      ) : (
        `Staged AI edits are pending across ${totalChangedTables} table(s). Apply or discard them before editing other tables, or open any highlighted tab in the left sidebar or AI panel to inspect them.`
      )}
    </Alert>
  );
}
