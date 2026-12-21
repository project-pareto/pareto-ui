import React from 'react';
import {Button, TextField, Typography} from '@mui/material';
import type {ValidationIssue} from '../../types';

export interface InlineCellEditDraft {
  table: string;
  keys: string[];
  rawValue: string;
}

export interface EditableIssueTarget {
  editKey: string;
  table: string;
  keys: string[];
  quickValue: number | null;
  quickLabel: string | null;
}

/** Return editable cell coordinates and optional quick-fill value for an issue, or null if not inline-editable. */
export function getEditableIssueTarget(issue: ValidationIssue): EditableIssueTarget | null {
  if (!issue.table || issue.table === 'TimePeriods' || issue.table === 'Units' || issue.area === 'map') {
    return null;
  }
  let keys: string[] = [];
  if (issue.code === 'missing_value' || issue.code === 'default_used' || issue.code === 'invalid_value') {
    keys = [...(issue.row || []), ...(issue.period ? [issue.period] : [])];
  } else if (
    issue.code === 'nonnumeric_value' ||
    issue.code === 'initial_storage_capacity' ||
    issue.code === 'network_capacity'
  ) {
    keys = [...(issue.row || [])];
  } else {
    return null;
  }
  if (!keys.length) return null;

  let quickValue: number | null = null;
  let quickLabel: string | null = null;
  if (issue.code === 'default_used') {
    const match = issue.message.match(/The model uses (-?\d+(?:\.\d+)?)\b/);
    if (match) {
      quickValue = Number(match[1]);
      quickLabel = `Use ${match[1]}`;
    }
  } else if (issue.code === 'missing_value' && /explicit zero/i.test(issue.message)) {
    quickValue = 0;
    quickLabel = 'Set 0';
  }

  return {
    editKey: JSON.stringify([issue.table, ...keys]),
    table: issue.table,
    keys,
    quickValue,
    quickLabel,
  };
}

export const isValidDraftNumber = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed);
};

interface InlineIssueEditorProps {
  target: EditableIssueTarget;
  draftRaw: string;
  unitLabel: string;
  editingDisabled: boolean;
  onCellEditChange: (editKey: string, draft: InlineCellEditDraft | null) => void;
  onSubmitCellEdits?: () => void;
}

/** Inline numeric cell editor and quick-fill action rendered inside ValidationIssues rows. */
export default function InlineIssueEditor({
  target,
  draftRaw,
  unitLabel,
  editingDisabled,
  onCellEditChange,
  onSubmitCellEdits,
}: InlineIssueEditorProps) {
  const hasDraftText = draftRaw.trim().length > 0;
  const isInvalidNumber = hasDraftText && !isValidDraftNumber(draftRaw);

  return (
    <>
      <TextField
        size="small"
        value={draftRaw}
        disabled={editingDisabled}
        error={isInvalidNumber}
        placeholder="Enter value…"
        onChange={event => {
          const nextVal = event.target.value;
          if (!nextVal.trim()) {
            onCellEditChange(target.editKey, null);
          } else {
            onCellEditChange(target.editKey, {
              table: target.table,
              keys: target.keys,
              rawValue: nextVal,
            });
          }
        }}
        onKeyDown={event => {
          if (event.key === 'Enter' && onSubmitCellEdits && !isInvalidNumber) {
            event.preventDefault();
            onSubmitCellEdits();
          }
        }}
        inputProps={{
          'aria-label': `Value for ${target.table} ${target.keys.join(' / ')}`,
          inputMode: 'decimal',
        }}
        sx={{width: 150, bgcolor: hasDraftText && !isInvalidNumber ? 'rgba(1, 103, 143, 0.06)' : '#ffffff'}}
      />
      {unitLabel && (
        <Typography variant="caption" color="text.secondary">
          {unitLabel}
        </Typography>
      )}
      {target.quickLabel !== null && draftRaw.trim() !== String(target.quickValue) && (
        <Button
          size="small"
          variant="outlined"
          disabled={editingDisabled}
          aria-label={`${target.quickLabel} for ${target.table} ${target.keys.join(' / ')}`}
          onClick={() =>
            onCellEditChange(target.editKey, {
              table: target.table,
              keys: target.keys,
              rawValue: String(target.quickValue),
            })
          }
          sx={{textTransform: 'none', py: 0.25}}
        >
          {target.quickLabel}
        </Button>
      )}
      {isInvalidNumber && (
        <Typography variant="caption" color="error">
          Enter a finite number
        </Typography>
      )}
    </>
  );
}
