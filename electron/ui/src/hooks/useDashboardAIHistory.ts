import { useEffect, useMemo, useRef, useState } from 'react';
import { AI_PANEL_EXPANDED_WIDTH, AI_PANEL_WIDTH } from '../components/AISidePanel/AISidePanel';
import { useOptionalAIPrompt } from '../context/AIPromptContext';
import { getParameterTable } from '../parameterTables';
import type { ParameterTable, Scenario, ScenarioPropagation, ScenarioUndoEntry } from '../types';
import { buildMergedSaveScenario, buildPreviewScenario, computeAIDiff } from '../utils/aiStaging';

interface UseDashboardAIHistoryArgs {
  scenario: Scenario | null;
  section: number;
  category: string | null;
  backgroundTasks: Array<string | number>;
  isSaving: boolean;
  isStartingOptimization: boolean;
  inputDataEdited: boolean;
  hasPendingCompletionEdits?: boolean;
  confirmDiscardCompletionEdits?: () => boolean;
  setInputDataEdited: (edited: boolean) => void;
  handleSetSection: (section: number) => void;
  handleSetCategory: (category: string) => void;
  handleUpdateExcel: (id: string | number, tableKey: string, updatedTable: ParameterTable) => Promise<boolean>;
  updateScenario: (
    updatedScenario: Scenario,
    keepOptimized?: boolean,
    propagateChanges?: ScenarioPropagation,
    options?: { optimistic?: boolean },
  ) => Promise<boolean>;
  syncScenarioData: () => void;
  undoHistory?: ScenarioUndoEntry[];
  redoHistory?: ScenarioUndoEntry[];
  canRevertSaved?: boolean;
  canRedoSaved?: boolean;
  getLatestUndoEntry?: (id?: string | number) => ScenarioUndoEntry | null;
  revertLastSavedChange?: (id?: string | number) => Promise<ScenarioUndoEntry | null>;
  redoLastRevertedChange?: (id?: string | number) => Promise<ScenarioUndoEntry | null>;
  discardDraftEdits?: (id?: string | number) => void;
  markNextSaveMeta?: (id: string | number, meta: { label: string; source: 'user' | 'ai' }) => void;
  clearTransientSaveError?: (id?: string | number) => void;
  onTriggerRevalidate: () => void;
}

export function useDashboardAIHistory({
  scenario,
  section,
  category,
  backgroundTasks,
  isSaving,
  isStartingOptimization,
  inputDataEdited,
  hasPendingCompletionEdits = false,
  confirmDiscardCompletionEdits,
  setInputDataEdited,
  handleSetSection,
  handleSetCategory,
  handleUpdateExcel,
  updateScenario,
  syncScenarioData,
  undoHistory = [],
  redoHistory = [],
  canRevertSaved = false,
  canRedoSaved = false,
  getLatestUndoEntry,
  revertLastSavedChange,
  redoLastRevertedChange,
  discardDraftEdits,
  markNextSaveMeta,
  clearTransientSaveError,
  onTriggerRevalidate,
}: UseDashboardAIHistoryArgs) {
  const [pendingAITable, setPendingAITable] = useState<string | null>(null);
  const [isApplyingAI, setIsApplyingAI] = useState(false);
  const [isReverting, setIsReverting] = useState(false);
  const [isRedoing, setIsRedoing] = useState(false);
  const applyingScenarioIdRef = useRef<string | null>(null);
  const selectedScenarioIdRef = useRef<string | number | undefined>(scenario?.id);
  selectedScenarioIdRef.current = scenario?.id;

  useEffect(() => {
    setPendingAITable(null);
  }, [scenario?.id]);

  useEffect(() => () => {
    selectedScenarioIdRef.current = undefined;
  }, []);

  const {
    isAvailable: isAIAvailable,
    isPanelOpen,
    isPanelExpanded,
    isRunning,
    requestScenarioId,
    openPanel,
    getThread,
    updateStagedParameterTable,
    invalidateStaleStagedUpdates,
    discardStagedUpdates,
    markStagedUpdatesApplied,
    appendSystemNotice,
    revertStagedTable,
    revertStagedSet,
    revertStagedCell,
  } = useOptionalAIPrompt();

  const aiThread = getThread?.(scenario?.id);
  const latestUndoEntry = undoHistory.length > 0 ? undoHistory[undoHistory.length - 1] : null;
  const aiDiff = useMemo(
    () => computeAIDiff(scenario?.data_input, aiThread?.stagedScenario),
    [scenario?.data_input, aiThread?.stagedScenario],
  );
  const previewScenario = useMemo(
    () => buildPreviewScenario(scenario, aiThread?.stagedScenario),
    [scenario, aiThread?.stagedScenario],
  );

  const showAIPanel = Boolean(scenario && isAIAvailable && isPanelOpen);
  const isAIRunningForScenario = Boolean(isRunning && scenario && requestScenarioId === Number(scenario.id));
  const activeAIPanelWidth = isPanelExpanded ? AI_PANEL_EXPANDED_WIDTH : AI_PANEL_WIDTH;

  useEffect(() => {
    if (
      scenario?.id !== undefined &&
      scenario?.id !== null &&
      applyingScenarioIdRef.current !== String(scenario.id) &&
      aiThread?.stagedScenario &&
      aiThread.stagedBaseRevision &&
      scenario.input_revision &&
      aiThread.stagedBaseRevision !== scenario.input_revision
    ) {
      invalidateStaleStagedUpdates?.(scenario.id, scenario.input_revision);
    }
  }, [
    scenario?.id,
    scenario?.input_revision,
    aiThread?.stagedScenario,
    aiThread?.stagedBaseRevision,
    isApplyingAI,
    invalidateStaleStagedUpdates,
  ]);

  const hasRunningOptimization = Boolean(
    scenario && backgroundTasks.some(t => String(t) === String(scenario.id)),
  );
  const isOptimizationBusy = Boolean(isStartingOptimization || hasRunningOptimization);

  const handleApplyStagedAI = async () => {
    if (
      !scenario ||
      !aiThread?.stagedScenario ||
      isApplyingAI ||
      applyingScenarioIdRef.current !== null ||
      inputDataEdited ||
      hasPendingCompletionEdits ||
      isAIRunningForScenario ||
      isSaving ||
      isReverting ||
      isRedoing ||
      isOptimizationBusy
    ) {
      return;
    }
    const targetId = scenario.id;
    applyingScenarioIdRef.current = String(targetId);
    setIsApplyingAI(true);
    const prevUndoId = getLatestUndoEntry?.(targetId)?.id;
    try {
      const merged = buildMergedSaveScenario(scenario, aiThread.stagedScenario);
      const aiUndoLabel =
        aiDiff.totalChangedTables > 0
          ? `AI changes (${aiDiff.totalChangedTables} table${aiDiff.totalChangedTables === 1 ? '' : 's'}, ${aiDiff.totalChangedCells} cell${aiDiff.totalChangedCells === 1 ? '' : 's'})`
          : 'AI scenario changes';
      markNextSaveMeta?.(targetId, { label: aiUndoLabel, source: 'ai' });
      const saved = await updateScenario(merged, false, 'json', { optimistic: false });
      if (saved) {
        const latestUndoId = getLatestUndoEntry?.(targetId)?.id;
        const newUndoId = latestUndoId && latestUndoId !== prevUndoId ? latestUndoId : undefined;
        const summary =
          aiDiff.totalChangedTables > 0
            ? `Applied AI edits across ${aiDiff.totalChangedTables} table${aiDiff.totalChangedTables === 1 ? '' : 's'} (${aiDiff.totalChangedCells} cell${aiDiff.totalChangedCells === 1 ? '' : 's'}).`
            : 'Applied staged AI updates to scenario.';
        const shouldRevalidate = markStagedUpdatesApplied?.(targetId, summary, newUndoId);
        if (String(selectedScenarioIdRef.current) === String(targetId)) {
          setInputDataEdited(false);
          if (shouldRevalidate) {
            onTriggerRevalidate();
          }
        }
      }
    } finally {
      applyingScenarioIdRef.current = null;
      setIsApplyingAI(false);
    }
  };

  const handleDiscardStagedAI = () => {
    if (!scenario) return;
    discardStagedUpdates?.(scenario.id);
    clearTransientSaveError?.(scenario.id);
  };

  const handleRevertManualEdits = () => {
    setInputDataEdited(false);
    if (discardDraftEdits) {
      discardDraftEdits(scenario?.id);
    } else {
      syncScenarioData();
    }
  };

  const handleRevertSaved = async () => {
    if (
      !scenario ||
      isReverting ||
      isRedoing ||
      isApplyingAI ||
      isSaving ||
      isAIRunningForScenario ||
      isOptimizationBusy ||
      inputDataEdited ||
      hasPendingCompletionEdits ||
      aiDiff.hasStagedChanges
    ) {
      return;
    }
    const targetId = scenario.id;
    setIsReverting(true);
    try {
      const reverted = await revertLastSavedChange?.(targetId);
      if (reverted) {
        if (String(selectedScenarioIdRef.current) === String(targetId)) {
          setInputDataEdited(false);
        }
        if (reverted.source === 'ai') {
          appendSystemNotice?.(targetId, `Reverted ${reverted.label}.`);
        }
      }
    } finally {
      setIsReverting(false);
    }
  };

  const handleGlobalRevert = async () => {
    if (inputDataEdited) {
      handleRevertManualEdits();
      return;
    }
    if (hasPendingCompletionEdits) {
      return;
    }
    if (aiDiff.hasStagedChanges) {
      handleDiscardStagedAI();
      return;
    }
    if (canRevertSaved) {
      await handleRevertSaved();
    }
  };

  const revertBlocked = Boolean(
    !scenario ||
      isSaving ||
      isApplyingAI ||
      isReverting ||
      isRedoing ||
      isAIRunningForScenario ||
      isStartingOptimization ||
      backgroundTasks.some(t => String(t) === String(scenario.id)),
  );
  const canGlobalRevert =
    !revertBlocked &&
    (inputDataEdited || (!hasPendingCompletionEdits && Boolean(aiDiff.hasStagedChanges || canRevertSaved)));
  const globalRevertLabel = inputDataEdited
    ? 'Revert unsaved table edits'
    : hasPendingCompletionEdits
      ? 'Save or clear inline edits before reverting'
      : aiDiff.hasStagedChanges
        ? 'Revert staged AI changes'
        : latestUndoEntry
          ? `Revert: ${latestUndoEntry.label}`
          : 'No changes to revert';

  const latestRedoEntry = redoHistory.length > 0 ? redoHistory[redoHistory.length - 1] : null;
  const handleRedoSaved = async () => {
    if (
      !scenario ||
      isRedoing ||
      isReverting ||
      isApplyingAI ||
      isSaving ||
      isAIRunningForScenario ||
      isOptimizationBusy ||
      inputDataEdited ||
      hasPendingCompletionEdits ||
      aiDiff.hasStagedChanges
    ) {
      return;
    }
    const targetId = scenario.id;
    setIsRedoing(true);
    try {
      const redone = await redoLastRevertedChange?.(targetId);
      if (redone) {
        if (String(selectedScenarioIdRef.current) === String(targetId)) {
          setInputDataEdited(false);
        }
        if (redone.source === 'ai') {
          appendSystemNotice?.(targetId, `Re-applied ${redone.label}.`);
        }
      }
    } finally {
      setIsRedoing(false);
    }
  };
  const canGlobalRedo =
    !revertBlocked &&
    !inputDataEdited &&
    !hasPendingCompletionEdits &&
    !aiDiff.hasStagedChanges &&
    Boolean(canRedoSaved);
  const globalRedoLabel =
    (inputDataEdited || hasPendingCompletionEdits || aiDiff.hasStagedChanges) && latestRedoEntry
      ? 'Resolve unsaved or staged edits before redoing'
      : latestRedoEntry
        ? `Redo: ${latestRedoEntry.label}`
        : 'No reverted changes to redo';

  const handleSelectAITable = (tableKey: string) => {
    if (section === 0 && category === tableKey) return;
    if (inputDataEdited) {
      setPendingAITable(tableKey);
      return;
    }
    handleSetSection(0);
    handleSetCategory(tableKey);
  };

  const handleSaveBeforeAITableSwitch = async () => {
    if (!scenario || !pendingAITable || isSaving) return;
    const table = category ? getParameterTable(scenario.data_input?.df_parameters, category) : undefined;
    if (!category || !table) return;
    const targetId = scenario.id;
    const target = pendingAITable;
    const saved = await handleUpdateExcel(targetId, category, table);
    if (saved === false) return;
    if (String(selectedScenarioIdRef.current) !== String(targetId)) return;
    setPendingAITable(null);
    setInputDataEdited(false);
    handleSetSection(0);
    handleSetCategory(target);
  };

  const handleDiscardBeforeAITableSwitch = () => {
    const target = pendingAITable;
    setPendingAITable(null);
    setInputDataEdited(false);
    if (discardDraftEdits) {
      discardDraftEdits(scenario?.id);
    } else {
      syncScenarioData();
    }
    if (target) {
      handleSetSection(0);
      handleSetCategory(target);
    }
  };

  const mapEditDisabled = Boolean(
    aiDiff.hasStagedChanges ||
      isAIRunningForScenario ||
      isApplyingAI ||
      isSaving ||
      isReverting ||
      isRedoing ||
      isOptimizationBusy,
  );

  const toolbarProps = {
    aiStagedCount: aiDiff.totalChangedTables + aiDiff.changedSets.length,
    isAIRunning: isAIRunningForScenario,
    canRevert: canGlobalRevert,
    revertLabel: globalRevertLabel,
    isReverting,
    onRevert: handleGlobalRevert,
    canRedo: canGlobalRedo,
    redoLabel: globalRedoLabel,
    isRedoing,
    onRedo: handleRedoSaved,
    undoHistory,
    redoHistory,
    hasPendingCompletionEdits,
    onDiscardManualEdits: handleRevertManualEdits,
  };

  const dataInputAIProps = {
    aiDiff,
    isApplyingAI,
    isAIRunning: isAIRunningForScenario,
    isBusyAI: isReverting || isRedoing || isOptimizationBusy,
    onApplyAIStaged: handleApplyStagedAI,
    onDiscardAIStaged: handleDiscardStagedAI,
    onDiscardManualEdits: handleRevertManualEdits,
    onRevertStagedCell: scenario
      ? (tableKey: string, rowIdx: number, colIdx: number) =>
          revertStagedCell?.(scenario.id, tableKey, rowIdx, colIdx, scenario.data_input)
      : undefined,
    onUpdateStagedTable: scenario
      ? (tableKey: string, updatedTable: ParameterTable) =>
          updateStagedParameterTable?.(scenario.id, tableKey, updatedTable, scenario.data_input, scenario.input_revision)
      : undefined,
  };

  const pendingBannerProps = {
    scenario,
    section,
    category,
    aiDiff,
    isPanelOpen: Boolean(isPanelOpen),
    isAIAvailable: Boolean(isAIAvailable),
    openPanel,
    onDiscard: handleDiscardStagedAI,
    onApply: handleApplyStagedAI,
    isApplyingAI,
    isAIRunning: isAIRunningForScenario,
    isSaving,
    isBusy: isReverting || isRedoing || isOptimizationBusy,
    edited: inputDataEdited || hasPendingCompletionEdits,
  };

  const overlayProps = {
    scenario,
    showAIPanel,
    aiDiff,
    category,
    isApplyingAI,
    isSaving,
    isReverting,
    isRedoing,
    isOptimizationBusy,
    hasUnsavedTableEdits: inputDataEdited || hasPendingCompletionEdits,
    onSelectTable: (tableKey: string) => {
      if ((section !== 0 || category !== tableKey) && confirmDiscardCompletionEdits && !confirmDiscardCompletionEdits()) return;
      handleSelectAITable(tableKey);
    },
    onApplyStaged: handleApplyStagedAI,
    onDiscardStaged: handleDiscardStagedAI,
    onRevertStagedTable: (tableKey: string) => scenario && revertStagedTable?.(scenario.id, tableKey, scenario.data_input),
    onRevertStagedSet: (setName: string) => scenario && revertStagedSet?.(scenario.id, setName, scenario.data_input),
    latestUndoEntry,
    canRevertSaved,
    onRevertAppliedAI: handleRevertSaved,
    pendingAITable,
    setPendingAITable,
    onSaveBeforeSwitch: handleSaveBeforeAITableSwitch,
    onDiscardBeforeSwitch: handleDiscardBeforeAITableSwitch,
  };

  return {
    isAIAvailable,
    isPanelOpen,
    openPanel,
    showAIPanel,
    activeAIPanelWidth,
    isAIRunningForScenario,
    aiDiff,
    previewScenario,
    latestUndoEntry,
    isApplyingAI,
    isReverting,
    isRedoing,
    isOptimizationBusy,
    mapEditDisabled,
    toolbarProps,
    dataInputAIProps,
    pendingBannerProps,
    overlayProps,
    pendingAITable,
    setPendingAITable,
    canGlobalRevert,
    globalRevertLabel,
    canGlobalRedo,
    globalRedoLabel,
    handleApplyStagedAI,
    handleDiscardStagedAI,
    handleRevertManualEdits,
    handleRevertSaved,
    handleGlobalRevert,
    handleRedoSaved,
    handleSelectAITable,
    handleSaveBeforeAITableSwitch,
    handleDiscardBeforeAITableSwitch,
    updateStagedParameterTable,
    revertStagedTable,
    revertStagedSet,
    revertStagedCell,
  };
}
