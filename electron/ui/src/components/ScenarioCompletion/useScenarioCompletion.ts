import {useEffect, useMemo, useRef, useState} from 'react';
import {useApp} from '../../AppContext';
import {useScenario} from '../../context/ScenarioContext';
import {useOptionalAIPrompt} from '../../context/AIPromptContext';
import {ApiClientError} from '../../services/apiClient';
import {
  advanceToOptimizationSetup,
  checkScenarioFeasibility,
  getScenarioReadiness,
  saveCompletionCells,
  savePlanningHorizon,
  validateScenario,
} from '../../services/app.service';
import type {CompletionCellEdit, Scenario, ScenarioValidation, ScenarioValidationResult, ValidationIssue} from '../../types';
import {buildValidationAIPrompt} from '../../utils/aiThreads';
import {hasScenarioValidationErrors} from '../ScenarioValidationDialog/ScenarioValidationDialog';
import {isValidDraftNumber, type InlineCellEditDraft} from '../ScenarioValidationDialog/ValidationIssues';

const MAX_MODEL_CHECK_CACHE = 50;
const modelCheckCache = new Map<string, ScenarioValidationResult>();
const pendingSyncValidatedKeys = new Set<string>();

const setCachedModelCheck = (key: string, value: ScenarioValidationResult) => {
  if (modelCheckCache.has(key)) {
    modelCheckCache.delete(key);
  } else if (modelCheckCache.size >= MAX_MODEL_CHECK_CACHE) {
    const oldestKey = modelCheckCache.keys().next().value;
    if (oldestKey !== undefined) {
      modelCheckCache.delete(oldestKey);
      pendingSyncValidatedKeys.delete(oldestKey);
    }
  }
  modelCheckCache.set(key, value);
};

export interface UseScenarioCompletionProps {
  scenario: Scenario;
  disabled: boolean;
  onSelect: (issue: ValidationIssue) => void;
  validateSignal?: number;
  onConsumeValidateSignal?: () => void;
  onAdvance?: () => void;
  syncScenarioData?: () => void;
  onPendingInlineEditsChange?: (hasPending: boolean) => void;
}

/** State, readiness/validation fetching, inline edits, and planning period handlers for ScenarioCompletion. */
export function useScenarioCompletion({
  scenario,
  disabled,
  onSelect,
  validateSignal = 0,
  onConsumeValidateSignal,
  onAdvance,
  syncScenarioData,
  onPendingInlineEditsChange,
}: UseScenarioCompletionProps) {
  const {port} = useApp();
  const {acceptSavedScenario, runScenarioSave, inputFocus, isSaving} = useScenario();
  const commitDirectSave = async (
    targetId: string | number,
    work: () => Promise<Scenario | null | undefined>,
  ): Promise<Scenario | null> => {
    if (runScenarioSave) {
      return runScenarioSave(targetId, work);
    }
    const saved = await work();
    if (saved) acceptSavedScenario(saved);
    return saved ?? null;
  };
  const {isAvailable: isAIAvailable, isRunning: isAIRunning, openPanel, sendChatMessage} = useOptionalAIPrompt();
  const [readiness, setReadiness] = useState<ScenarioValidationResult | null>(null);
  const [section, setSection] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [periodsOpen, setPeriodsOpen] = useState(false);
  const [periodsError, setPeriodsError] = useState<string | null>(null);
  const [periodText, setPeriodText] = useState('');
  const [saving, setSaving] = useState(false);
  const [cellEdits, setCellEdits] = useState<Record<string, InlineCellEditDraft>>({});
  const [savingCells, setSavingCells] = useState(false);
  const [cellSaveError, setCellSaveError] = useState<string | null>(null);
  const [validatingModel, setValidatingModel] = useState(false);
  const [checkingFeasibility, setCheckingFeasibility] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const readinessVersion = useRef(0);
  const readinessControllerRef = useRef<AbortController | null>(null);
  const validationVersion = useRef(0);
  const cellSaveVersion = useRef(0);
  const advanceVersion = useRef(0);
  const periodsVersion = useRef(0);
  const validateSignalRef = useRef(validateSignal);
  validateSignalRef.current = validateSignal;
  const scenarioIdRef = useRef(scenario.id);
  scenarioIdRef.current = scenario.id;
  const busy = disabled || Boolean(isSaving) || saving || savingCells || validatingModel || advancing;

  const autoSelectSectionIfNeeded = (result: ScenarioValidation) => {
    setSection(prev => {
      if (prev !== null) return prev;
      const firstWithErrors = result.sections?.find(s => s.error_count > 0);
      if (firstWithErrors) return firstWithErrors.id;
      const firstWithWarnings = result.sections?.find(s => s.warning_count > 0);
      return firstWithWarnings ? firstWithWarnings.id : null;
    });
  };

  useEffect(() => {
    setReadiness(null);
    setError(null);
    setPeriodsOpen(false);
    setCellEdits({});
    setCellSaveError(null);
    setPeriodsError(null);
    setSection(null);
    setValidatingModel(false);
    setCheckingFeasibility(false);
    setAdvancing(false);
    setSaving(false);
    setSavingCells(false);
    readinessVersion.current += 1;
    validationVersion.current += 1;
    cellSaveVersion.current += 1;
    advanceVersion.current += 1;
    periodsVersion.current += 1;
  }, [scenario.id]);

  useEffect(() => {
    setCellEdits({});
    setCellSaveError(null);
  }, [scenario.id, scenario.input_revision]);

  const handleRunValidation = async (solve = false) => {
    if (busy) return;
    const targetId = scenario.id;
    const version = ++validationVersion.current;
    readinessVersion.current += 1;
    readinessControllerRef.current?.abort();
    setValidatingModel(true);
    setCheckingFeasibility(solve);
    setError(null);
    try {
      const result = await (solve
        ? checkScenarioFeasibility(port, targetId)
        : validateScenario(port, targetId));
      const cacheKey = `${port}:${targetId}:${result.revision}`;
      if (result.state !== 'outdated' && result.model_check !== 'not_run') {
        setCachedModelCheck(cacheKey, result);
        pendingSyncValidatedKeys.add(cacheKey);
      } else {
        modelCheckCache.delete(cacheKey);
        pendingSyncValidatedKeys.delete(cacheKey);
      }
      if (validationVersion.current !== version || scenarioIdRef.current !== targetId) return;
      setReadiness(result);
      autoSelectSectionIfNeeded(result);
      syncScenarioData?.();
    } catch (err) {
      if (validationVersion.current !== version || scenarioIdRef.current !== targetId) return;
      setError(err instanceof Error ? err.message : 'Unable to validate scenario.');
    } finally {
      if (validationVersion.current === version) {
        setValidatingModel(false);
        setCheckingFeasibility(false);
      }
    }
  };

  useEffect(() => {
    if (scenario.input_revision === undefined) return;
    const prefix = `${port}:${scenario.id}:`;
    const activeKey = `${prefix}${scenario.input_revision}`;
    for (const key of Array.from(pendingSyncValidatedKeys)) {
      if (key.startsWith(prefix) && key !== activeKey) {
        pendingSyncValidatedKeys.delete(key);
      }
    }
    if (
      scenario.validation?.revision === scenario.input_revision &&
      scenario.validation.model_check !== 'not_run'
    ) {
      pendingSyncValidatedKeys.delete(activeKey);
    }
  }, [port, scenario.id, scenario.input_revision, scenario.validation?.revision, scenario.validation?.model_check]);

  useEffect(() => {
    if (disabled || validateSignalRef.current > 0) return;
    const controller = new AbortController();
    readinessControllerRef.current = controller;
    const targetId = scenario.id;
    const version = ++readinessVersion.current;
    setReadiness(null);
    getScenarioReadiness(port, targetId, controller.signal).then(result => {
      if (!controller.signal.aborted && readinessVersion.current === version && scenarioIdRef.current === targetId) {
        const cacheKey = `${port}:${targetId}:${result.revision}`;
        const backendClearedModelCheck =
          scenario.validation?.revision === result.revision &&
          scenario.validation.model_check === 'not_run' &&
          !pendingSyncValidatedKeys.has(cacheKey);
        if (backendClearedModelCheck) modelCheckCache.delete(cacheKey);
        const cached = backendClearedModelCheck ? undefined : modelCheckCache.get(cacheKey);
        const effective = cached || result;
        setReadiness(effective);
        setError(null);
        autoSelectSectionIfNeeded(effective);
      }
    }).catch(err => {
      if (!controller.signal.aborted && readinessVersion.current === version && scenarioIdRef.current === targetId) {
        setError(err.message);
      }
    });
    return () => {
      controller.abort();
      if (readinessControllerRef.current === controller) {
        readinessControllerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port, scenario.id, scenario.input_revision, disabled]);

  useEffect(() => {
    if (disabled || busy || validateSignal <= 0) return;
    onConsumeValidateSignal?.();
    void handleRunValidation(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validateSignal, disabled, busy]);

  const openPeriods = () => {
    setPeriodsError(null);
    setPeriodText((readiness?.periods || scenario.data_input?.df_sets?.TimePeriods || []).join('\n'));
    setPeriodsOpen(true);
  };
  useEffect(() => {
    if (inputFocus?.table === 'TimePeriods') openPeriods();
    // Focus follows an explicit issue selection, not every readiness refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputFocus]);

  const periods = periodText.split(/[\n,]+/).map(t => t.trim()).filter(Boolean);
  const removed = (readiness?.periods || []).filter(period => !periods.includes(period));
  const selectedSection = readiness?.sections?.find(item => item.id === section);
  const sectionIssues = useMemo(
    () => (readiness?.issues || []).filter(issue => issue.section === section),
    [readiness?.issues, section],
  );

  const pendingDraftEntries = useMemo(
    () => Object.entries(cellEdits).filter(([, draft]) => draft.rawValue.trim().length > 0),
    [cellEdits],
  );
  const hasInvalidDraft = useMemo(
    () => pendingDraftEntries.some(([, draft]) => !isValidDraftNumber(draft.rawValue)),
    [pendingDraftEntries],
  );

  useEffect(() => {
    onPendingInlineEditsChange?.(pendingDraftEntries.length > 0);
  }, [pendingDraftEntries.length, onPendingInlineEditsChange]);

  useEffect(() => {
    return () => {
      onPendingInlineEditsChange?.(false);
    };
  }, [onPendingInlineEditsChange]);

  const selectIssue = (issue: ValidationIssue) => {
    if (pendingDraftEntries.length > 0) {
      if (!window.confirm('You have unsaved inline edits. Discard them and open the table?')) {
        return;
      }
      setCellEdits({});
      setCellSaveError(null);
    }
    if (issue.table === 'TimePeriods') { openPeriods(); return; }
    onSelect(issue);
  };

  const handleCellEditChange = (editKey: string, draft: InlineCellEditDraft | null) => {
    setCellSaveError(null);
    setCellEdits(prev => {
      const next = {...prev};
      if (!draft || !draft.rawValue.trim()) {
        delete next[editKey];
      } else {
        next[editKey] = draft;
      }
      return next;
    });
  };

  const clearCellEdits = () => {
    setCellEdits({});
    setCellSaveError(null);
  };

  const handleSaveInlineEdits = async () => {
    if (!readiness?.revision || !pendingDraftEntries.length || hasInvalidDraft || busy) {
      return;
    }
    const targetId = scenario.id;
    const version = ++cellSaveVersion.current;
    const editsPayload: CompletionCellEdit[] = pendingDraftEntries.map(([, draft]) => ({
      table: draft.table,
      keys: draft.keys,
      value: Number(draft.rawValue.trim()),
    }));
    setSavingCells(true);
    setCellSaveError(null);
    try {
      await commitDirectSave(targetId, () =>
        saveCompletionCells(port, targetId, {
          revision: readiness.revision,
          edits: editsPayload,
        }),
      );
      if (cellSaveVersion.current !== version || scenarioIdRef.current !== targetId) return;
      setCellEdits({});
    } catch (err) {
      if (cellSaveVersion.current !== version || scenarioIdRef.current !== targetId) return;
      setCellSaveError(err instanceof Error ? err.message : 'Unable to save inline edits.');
    } finally {
      if (cellSaveVersion.current === version) {
        setSavingCells(false);
      }
    }
  };

  const handleAskAI = () => {
    if (!readiness || isAIRunning || busy) return;
    openPanel?.({
      scenarioId: scenario.id,
      revalidateOnApply: true,
    });
    const autoPrompt = buildValidationAIPrompt(hasScenarioValidationErrors(readiness), readiness);
    void sendChatMessage?.(scenario.id, autoPrompt, scenario.data_input, {
      validationFindings: readiness,
      revalidateOnApply: true,
      baseRevision: scenario.input_revision,
    });
  };

  const handleAdvance = async () => {
    if (busy) return;
    const targetId = scenario.id;
    const version = ++advanceVersion.current;
    setAdvancing(true);
    setError(null);
    try {
      let hasSavedData = false;
      await commitDirectSave(targetId, async () => {
        const response = await advanceToOptimizationSetup(port, targetId);
        hasSavedData = Boolean(response?.data);
        return response?.data;
      });
      if (advanceVersion.current !== version || scenarioIdRef.current !== targetId) return;
      if (!hasSavedData) {
        syncScenarioData?.();
      }
      onAdvance?.();
    } catch (err) {
      if (advanceVersion.current !== version || scenarioIdRef.current !== targetId) return;
      setError(err instanceof Error ? err.message : 'Unable to advance to optimization setup.');
      if (err instanceof ApiClientError && err.validation && readiness) {
        if (readiness.revision) {
          const prevKey = `${port}:${targetId}:${readiness.revision}`;
          modelCheckCache.delete(prevKey);
          pendingSyncValidatedKeys.delete(prevKey);
        }
        if (err.validation.revision) {
          const nextKey = `${port}:${targetId}:${err.validation.revision}`;
          modelCheckCache.delete(nextKey);
          pendingSyncValidatedKeys.delete(nextKey);
        }
        setReadiness({
          ...readiness,
          ...err.validation,
          valid: Boolean(err.validation.valid),
          state: err.validation.state || 'outdated',
        });
      }
    } finally {
      if (advanceVersion.current === version) setAdvancing(false);
    }
  };

  const savePeriods = async () => {
    if (busy) return;
    const targetId = scenario.id;
    const version = ++periodsVersion.current;
    setSaving(true);
    setPeriodsError(null);
    try {
      await commitDirectSave(targetId, () =>
        savePlanningHorizon(port, targetId, periods, readiness?.revision),
      );
      if (periodsVersion.current !== version || scenarioIdRef.current !== targetId) return;
      setPeriodsOpen(false);
    } catch (err) {
      if (periodsVersion.current !== version || scenarioIdRef.current !== targetId) return;
      setPeriodsError(err instanceof Error ? err.message : 'Unable to save planning periods.');
    } finally {
      if (periodsVersion.current === version) setSaving(false);
    }
  };

  const hasValidationErrors = hasScenarioValidationErrors(readiness);
  const modelWasChecked = Boolean(readiness && (readiness.model_check !== 'not_run' || readiness.state === 'outdated'));

  return {
    port,
    acceptSavedScenario,
    runScenarioSave,
    isAIAvailable: Boolean(isAIAvailable),
    isAIRunning: Boolean(isAIRunning),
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
  };
}
