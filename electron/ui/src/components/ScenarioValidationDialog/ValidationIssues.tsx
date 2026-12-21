import React, {useEffect, useState} from 'react';
import {Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Tooltip, Typography} from '@mui/material';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import type {ValidationIssue} from '../../types';
import InlineIssueEditor, {
  getEditableIssueTarget,
  isValidDraftNumber,
  type EditableIssueTarget,
  type InlineCellEditDraft,
} from './InlineIssueEditor';

export {getEditableIssueTarget, isValidDraftNumber, type EditableIssueTarget, type InlineCellEditDraft};

export default function ValidationIssues({
  issues,
  onSelect,
  limit = 12,
  cellEdits,
  onCellEditChange,
  onSubmitCellEdits,
  unitsByTable,
  editingDisabled = false,
}: {
  issues: ValidationIssue[];
  onSelect?: (issue: ValidationIssue) => void;
  limit?: number;
  cellEdits?: Record<string, InlineCellEditDraft>;
  onCellEditChange?: (editKey: string, draft: InlineCellEditDraft | null) => void;
  onSubmitCellEdits?: () => void;
  unitsByTable?: Record<string, string>;
  editingDisabled?: boolean;
}) {
  const [helpIssue, setHelpIssue] = useState<ValidationIssue | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(limit);
  useEffect(() => {
    setVisibleLimit(limit);
  }, [limit, issues.length]);

  const effectiveLimit = onCellEditChange ? visibleLimit : limit;

  return <><Box component="ul" sx={{pl: 2.5, my: 1, textAlign: 'left'}}>
    {issues.slice(0, effectiveLimit).map((issue, index) => {
      const editableTarget = onCellEditChange ? getEditableIssueTarget(issue) : null;
      const draftRaw = editableTarget ? cellEdits?.[editableTarget.editKey]?.rawValue ?? '' : '';
      const unitLabel = editableTarget ? unitsByTable?.[editableTarget.table] || '' : '';

      return <Box component="li" key={editableTarget ? `${editableTarget.editKey}-${index}` : `${issue.code}-${index}`} sx={{mb: 1.25}}>
        <Box sx={{display: 'flex', alignItems: 'flex-start', gap: 0.5}}>
          <Typography variant="body2" color={issue.severity === 'error' ? 'error.main' : 'text.secondary'}>{issue.message}</Typography>
          {issue.help && <Tooltip title="How to address this issue">
            <IconButton size="small" aria-label={`How to address: ${issue.message}`} onClick={() => setHelpIssue(issue)}>
              <InfoOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>}
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" sx={{mt: editableTarget ? 0.5 : 0}}>
          {editableTarget && onCellEditChange && (
            <InlineIssueEditor
              target={editableTarget}
              draftRaw={draftRaw}
              unitLabel={unitLabel}
              editingDisabled={editingDisabled}
              onCellEditChange={onCellEditChange}
              onSubmitCellEdits={onSubmitCellEdits}
            />
          )}
          {onSelect && <Button size="small" onClick={() => onSelect(issue)}>
            {issue.table === 'TimePeriods' ? 'Review planning periods' : issue.area === 'map' ? 'Review network' : `Open ${issue.table || 'optimization settings'}`}
            {issue.row?.length ? ` · ${issue.row.join(' / ')}` : ''}{issue.period ? ` · ${issue.period}` : ''}
          </Button>}
        </Stack>
      </Box>;
    })}
    {issues.length > effectiveLimit && (
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{mt: 0.5}}>
        <Typography variant="body2">{issues.length - effectiveLimit} more items in this section. Resolve these and check again.</Typography>
        {onCellEditChange && (
          <Button size="small" onClick={() => setVisibleLimit(curr => curr + 25)} sx={{textTransform: 'none'}}>
            Show more
          </Button>
        )}
      </Stack>
    )}
  </Box>
    <Dialog open={!!helpIssue} onClose={() => setHelpIssue(null)} fullWidth maxWidth="sm" aria-labelledby="issue-help-title">
      <DialogTitle id="issue-help-title">How to address this issue</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{mb: 2}}>{helpIssue?.message}</Typography>
        <Typography>{helpIssue?.help?.rule}</Typography>
        <Box component="ol" sx={{pl: 2.5}}>{helpIssue?.help?.steps.map((step, index) =>
          <Typography component="li" variant="body2" key={index} sx={{mb: 1}}>{step}</Typography>)}</Box>
      </DialogContent>
      <DialogActions><Button onClick={() => setHelpIssue(null)}>Close</Button>
        {onSelect && helpIssue && <Button onClick={() => { onSelect(helpIssue); setHelpIssue(null); }}>Review affected input</Button>}
      </DialogActions>
    </Dialog>
  </>;
}
