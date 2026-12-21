import React, { useState } from 'react';
import { Box, Button, Chip, IconButton, Popover, Stack, Tooltip, Typography } from '@mui/material';
import HistoryIcon from '@mui/icons-material/History';
import RedoIcon from '@mui/icons-material/Redo';
import UndoIcon from '@mui/icons-material/Undo';
import type { ScenarioUndoEntry } from '../../types';

interface ChangeHistoryControlsProps {
  canRevert?: boolean;
  revertLabel?: string;
  isReverting?: boolean;
  onRevert?: () => void | Promise<void>;
  canRedo?: boolean;
  redoLabel?: string;
  isRedoing?: boolean;
  onRedo?: () => void | Promise<void>;
  undoHistory?: ScenarioUndoEntry[];
  redoHistory?: ScenarioUndoEntry[];
  inputDataEdited?: boolean;
  hasPendingCompletionEdits?: boolean;
  aiStagedCount?: number;
}

const formatHistoryTime = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export default function ChangeHistoryControls({
  canRevert = false,
  revertLabel = 'No changes to revert',
  isReverting = false,
  onRevert,
  canRedo = false,
  redoLabel = 'No reverted changes to redo',
  isRedoing = false,
  onRedo,
  undoHistory = [],
  redoHistory = [],
  inputDataEdited = false,
  hasPendingCompletionEdits = false,
  aiStagedCount = 0,
}: ChangeHistoryControlsProps): JSX.Element {
  const [historyAnchor, setHistoryAnchor] = useState<HTMLElement | null>(null);

  return (
    <>
      <Tooltip title={revertLabel}>
        <span>
          <Button
            onClick={() => void onRevert?.()}
            disabled={!canRevert || isReverting || isRedoing}
            variant="outlined"
            size="small"
            startIcon={<UndoIcon />}
            sx={{ borderColor: '#6094bc', color: '#015272' }}
          >
            {isReverting ? 'Reverting…' : 'Revert'}
          </Button>
        </span>
      </Tooltip>
      <Tooltip title={redoLabel}>
        <span>
          <Button
            onClick={() => void onRedo?.()}
            disabled={!canRedo || isRedoing || isReverting}
            variant="outlined"
            size="small"
            startIcon={<RedoIcon />}
            sx={{ borderColor: '#6094bc', color: '#015272' }}
          >
            {isRedoing ? 'Redoing…' : 'Redo'}
          </Button>
        </span>
      </Tooltip>
      <Tooltip title="Change history">
        <IconButton
          size="small"
          aria-label="Change history"
          onClick={event => setHistoryAnchor(event.currentTarget)}
          sx={{ color: '#015272', border: '1px solid #d5e0e6' }}
        >
          <HistoryIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Popover
        open={Boolean(historyAnchor)}
        anchorEl={historyAnchor}
        onClose={() => setHistoryAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ p: 1.75, width: 320, maxHeight: 380, overflowY: 'auto' }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
            Session Change History
          </Typography>
          {(inputDataEdited || hasPendingCompletionEdits || aiStagedCount > 0) && (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" sx={{ mb: 1.25 }}>
              {inputDataEdited && <Chip size="small" color="warning" label="Unsaved table edits" />}
              {hasPendingCompletionEdits && <Chip size="small" color="warning" label="Unsaved inline edits" />}
              {aiStagedCount > 0 && <Chip size="small" color="primary" label={`${aiStagedCount} staged AI item(s)`} />}
            </Stack>
          )}
          {redoHistory.length > 0 && (
            <Box sx={{ mb: 1.5 }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>
                Available to Redo ({redoHistory.length})
              </Typography>
              <Stack spacing={0.75}>
                {[...redoHistory].reverse().map((entry, idx) => (
                  <Box
                    key={`redo-${entry.id}-${idx}`}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 1,
                      p: 0.75,
                      borderRadius: 1,
                      border: '1px solid #e2eaef',
                      backgroundColor: '#f8fbfd',
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }} noWrap>
                        {entry.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {entry.source === 'ai' ? 'AI' : 'Manual'}
                        {formatHistoryTime(entry.timestamp) ? ` · ${formatHistoryTime(entry.timestamp)}` : ''}
                      </Typography>
                    </Box>
                    {idx === 0 && (
                      <Button
                        size="small"
                        aria-label="Redo latest change"
                        disabled={!canRedo || isRedoing || isReverting}
                        onClick={() => {
                          setHistoryAnchor(null);
                          void onRedo?.();
                        }}
                        sx={{ textTransform: 'none', minWidth: 0, px: 1 }}
                      >
                        Redo
                      </Button>
                    )}
                  </Box>
                ))}
              </Stack>
            </Box>
          )}
          {undoHistory.length > 0 ? (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>
                Saved Undo Stack ({undoHistory.length})
              </Typography>
              <Stack spacing={0.75}>
                {[...undoHistory].reverse().map((entry, idx) => (
                  <Box
                    key={`undo-${entry.id}-${idx}`}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 1,
                      p: 0.75,
                      borderRadius: 1,
                      border: '1px solid #e2eaef',
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }} noWrap>
                        {entry.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {entry.source === 'ai' ? 'AI' : 'Manual'}
                        {formatHistoryTime(entry.timestamp) ? ` · ${formatHistoryTime(entry.timestamp)}` : ''}
                      </Typography>
                    </Box>
                    {idx === 0 && !inputDataEdited && !hasPendingCompletionEdits && aiStagedCount === 0 && (
                      <Button
                        size="small"
                        aria-label="Undo latest change"
                        disabled={!canRevert || isReverting || isRedoing}
                        onClick={() => {
                          setHistoryAnchor(null);
                          void onRevert?.();
                        }}
                        sx={{ textTransform: 'none', minWidth: 0, px: 1 }}
                      >
                        Undo
                      </Button>
                    )}
                  </Box>
                ))}
              </Stack>
            </Box>
          ) : (
            redoHistory.length === 0 && (
              <Typography variant="caption" color="text.secondary">
                No changes recorded in this session yet.
              </Typography>
            )
          )}
        </Box>
      </Popover>
    </>
  );
}
