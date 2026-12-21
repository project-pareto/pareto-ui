import React, { useRef, useState } from 'react';
import { copyScenario as copyInputs, ScenarioEdit, scenarioEdits } from '../scenarioEdits';
import { updateScenario } from '../services/app.service';
import type {
  OptimizationStart,
  Scenario,
  ScenarioMap,
  ScenarioUndoEntry,
  ScenarioUndoSnapshot,
} from '../types';
import {
  buildRestoredScenario,
  extractUndoSnapshot,
  inferUndoLabel,
  makeUndoId,
  MAX_UNDO_STEPS,
  undoSnapshotsEqual,
  type OptimizedResultsCacheEntry,
} from '../utils/scenarioHistory';

export interface ScenarioHistoryActions {
  scenarios: ScenarioMap;
  queueScenarioEdit: (
    base: Scenario,
    edits: ScenarioEdit[],
    send: (current: Scenario) => Promise<Scenario>,
    options?: { skipUndo?: boolean; defaultLabel?: string; source?: 'user' | 'ai' },
  ) => Promise<boolean>;
  handleSetSection: (section: number) => void;
}

interface UseScenarioHistoryArgs {
  port: number;
  selectedId: React.MutableRefObject<string | null>;
  sectionRef: React.MutableRefObject<number>;
  pendingSavesRef: React.MutableRefObject<number>;
  savedScenarios: React.MutableRefObject<Record<string, Scenario>>;
  drafts: React.MutableRefObject<Record<string, Scenario>>;
  pendingEdits: React.MutableRefObject<Record<string, Array<{ edits: ScenarioEdit[] }>>>;
  failedSaves: React.MutableRefObject<Map<string, string>>;
  activeTasks: React.MutableRefObject<Array<string | number>>;
  starts: React.MutableRefObject<Record<string, OptimizationStart>>;
  actionsRef: React.MutableRefObject<ScenarioHistoryActions | null>;
}

/** Per-scenario saved undo/redo stacks, save-metadata tags, and optimized-results cache. */
export function useScenarioHistory({
  port,
  selectedId,
  sectionRef,
  pendingSavesRef,
  savedScenarios,
  drafts,
  pendingEdits,
  failedSaves,
  activeTasks,
  starts,
  actionsRef,
}: UseScenarioHistoryArgs) {
  const historyOpInFlightRef = useRef(false);
  const [undoStacks, setUndoStacks] = useState<Record<string, ScenarioUndoEntry[]>>({});
  const undoStacksRef = useRef<Record<string, ScenarioUndoEntry[]>>({});
  const [redoStacks, setRedoStacks] = useState<Record<string, ScenarioUndoEntry[]>>({});
  const redoStacksRef = useRef<Record<string, ScenarioUndoEntry[]>>({});
  const nextSaveMetaRef = useRef<Record<string, { label: string; source: 'user' | 'ai' }>>({});
  const optimizedResultsCacheRef = useRef<Record<string, Record<string, OptimizedResultsCacheEntry>>>({});

  const cacheOptimizedResults = (scenario?: Scenario | null) => {
    if (
      scenario?.results?.status === 'Optimized' &&
      scenario.results.input_revision &&
      scenario.input_revision === scenario.results.input_revision
    ) {
      const id = String(scenario.id);
      const rev = scenario.results.input_revision;
      const byRev = optimizedResultsCacheRef.current[id] || (optimizedResultsCacheRef.current[id] = {});
      if (rev in byRev) {
        delete byRev[rev];
      } else {
        const keys = Object.keys(byRev);
        if (keys.length >= MAX_UNDO_STEPS + 2) {
          delete byRev[keys[0]];
        }
      }
      byRev[rev] = {
        input_revision: rev,
        results: copyInputs(scenario.results),
        ...(scenario.optimized_override_values !== undefined
          ? { optimized_override_values: copyInputs(scenario.optimized_override_values) }
          : {}),
      };
    }
  };

  const pushUndoEntry = (id: string, entry: ScenarioUndoEntry) => {
    const existing = undoStacksRef.current[id] || [];
    const nextStack = [...existing, entry].slice(-MAX_UNDO_STEPS);
    const nextAll = { ...undoStacksRef.current, [id]: nextStack };
    undoStacksRef.current = nextAll;
    setUndoStacks(nextAll);
  };

  const pushRedoEntry = (id: string, entry: ScenarioUndoEntry) => {
    const existing = redoStacksRef.current[id] || [];
    const nextStack = [...existing, entry].slice(-MAX_UNDO_STEPS);
    const nextAll = { ...redoStacksRef.current, [id]: nextStack };
    redoStacksRef.current = nextAll;
    setRedoStacks(nextAll);
  };

  const clearUndoForScenario = (id: string) => {
    if (!undoStacksRef.current[id]) return;
    const nextAll = { ...undoStacksRef.current };
    delete nextAll[id];
    undoStacksRef.current = nextAll;
    setUndoStacks(nextAll);
  };

  const clearRedoForScenario = (id: string) => {
    if (!redoStacksRef.current[id]) return;
    const nextAll = { ...redoStacksRef.current };
    delete nextAll[id];
    redoStacksRef.current = nextAll;
    setRedoStacks(nextAll);
  };

  const clearHistoryForScenario = (id: string) => {
    clearUndoForScenario(id);
    clearRedoForScenario(id);
    delete nextSaveMetaRef.current[id];
    delete optimizedResultsCacheRef.current[id];
  };

  const markNextSaveMeta = (id: string | number, meta: { label: string; source: 'user' | 'ai' }) => {
    nextSaveMetaRef.current[String(id)] = meta;
  };

  const consumeNextSaveMeta = (id: string) => {
    const meta = nextSaveMetaRef.current[id];
    delete nextSaveMetaRef.current[id];
    return meta;
  };

  const recordSavedChange = (
    id: string,
    prevSaved: Scenario | null | undefined,
    saved: Scenario,
    meta?: { label?: string; source?: 'user' | 'ai' },
  ) => {
    if (!prevSaved) return;
    cacheOptimizedResults(prevSaved);
    const beforeSnap = extractUndoSnapshot(prevSaved);
    const afterSnap = extractUndoSnapshot(saved);
    if (!undoSnapshotsEqual(beforeSnap, afterSnap)) {
      clearRedoForScenario(id);
      pushUndoEntry(id, {
        id: makeUndoId(),
        label: meta?.label || inferUndoLabel(prevSaved, saved),
        source: meta?.source || 'user',
        timestamp: new Date().toISOString(),
        snapshot: beforeSnap,
      });
    }
  };

  const getLatestUndoEntry = (id?: string | number): ScenarioUndoEntry | null => {
    const targetId = String(id ?? selectedId.current ?? '');
    if (!targetId) return null;
    const stack = undoStacksRef.current[targetId];
    return stack && stack.length > 0 ? stack[stack.length - 1] : null;
  };

  const getLatestRedoEntry = (id?: string | number): ScenarioUndoEntry | null => {
    const targetId = String(id ?? selectedId.current ?? '');
    if (!targetId) return null;
    const stack = redoStacksRef.current[targetId];
    return stack && stack.length > 0 ? stack[stack.length - 1] : null;
  };

  const applyHistoryEntry = async (
    targetId: string,
    entry: ScenarioUndoEntry,
  ): Promise<ScenarioUndoSnapshot | null> => {
    const actions = actionsRef.current;
    if (
      !actions ||
      !targetId ||
      pendingSavesRef.current > 0 ||
      pendingEdits.current[targetId]?.length > 0 ||
      failedSaves.current.has(targetId)
    ) {
      return null;
    }
    if (activeTasks.current.some(task => String(task) === targetId)) return null;
    if (starts.current[targetId] && starts.current[targetId].phase !== 'rejected') return null;
    const base = drafts.current[targetId] || savedScenarios.current[targetId] || actions.scenarios[targetId];
    if (!base) return null;
    const previousSnapshot = extractUndoSnapshot(base);
    cacheOptimizedResults(base);
    const lookupRev = entry.snapshot.results_input_revision || entry.snapshot.input_revision;
    const cachedForEntry = lookupRev
      ? optimizedResultsCacheRef.current[targetId]?.[lookupRev]
      : undefined;
    const { restored, modelInputsChanged } = buildRestoredScenario(
      base,
      entry,
      cachedForEntry,
    );
    const ok = await actions.queueScenarioEdit(
      base,
      scenarioEdits(base, restored),
      async current => {
        const body = await updateScenario(port, { updatedScenario: current });
        return body.data;
      },
      { skipUndo: true },
    );
    if (!ok) return null;
    if (
      modelInputsChanged &&
      restored.results?.status !== 'Optimized' &&
      String(selectedId.current) === targetId &&
      (sectionRef.current === 2 || (sectionRef.current === 1 && restored.results?.status === 'Incomplete'))
    ) {
      actions.handleSetSection(0);
    }
    return previousSnapshot;
  };

  const revertLastSavedChange = async (id?: string | number): Promise<ScenarioUndoEntry | null> => {
    if (historyOpInFlightRef.current) return null;
    const targetId = String(id ?? selectedId.current ?? '');
    const stack = undoStacksRef.current[targetId] || [];
    if (!stack.length) return null;
    historyOpInFlightRef.current = true;
    try {
      const entry = stack[stack.length - 1];
      const previousSnapshot = await applyHistoryEntry(targetId, entry);
      if (!previousSnapshot || !savedScenarios.current[targetId]) return null;
      const currentStack = undoStacksRef.current[targetId] || [];
      const nextStack = currentStack.filter(item => item.id !== entry.id);
      const nextAll = { ...undoStacksRef.current, [targetId]: nextStack };
      undoStacksRef.current = nextAll;
      setUndoStacks(nextAll);
      pushRedoEntry(targetId, {
        ...entry,
        snapshot: previousSnapshot,
      });
      return entry;
    } finally {
      historyOpInFlightRef.current = false;
    }
  };

  const redoLastRevertedChange = async (id?: string | number): Promise<ScenarioUndoEntry | null> => {
    if (historyOpInFlightRef.current) return null;
    const targetId = String(id ?? selectedId.current ?? '');
    const stack = redoStacksRef.current[targetId] || [];
    if (!stack.length) return null;
    historyOpInFlightRef.current = true;
    try {
      const entry = stack[stack.length - 1];
      const previousSnapshot = await applyHistoryEntry(targetId, entry);
      if (!previousSnapshot || !savedScenarios.current[targetId]) return null;
      const currentStack = redoStacksRef.current[targetId] || [];
      const nextStack = currentStack.filter(item => item.id !== entry.id);
      const nextAll = { ...redoStacksRef.current, [targetId]: nextStack };
      redoStacksRef.current = nextAll;
      setRedoStacks(nextAll);
      pushUndoEntry(targetId, {
        ...entry,
        snapshot: previousSnapshot,
      });
      return entry;
    } finally {
      historyOpInFlightRef.current = false;
    }
  };

  const getCurrentState = ({
    scenarioData,
    pendingSaves,
    saveError,
    optimizationStarts,
    backgroundTasks,
  }: {
    scenarioData: Scenario | null;
    pendingSaves: number;
    saveError: string | null;
    optimizationStarts: Record<string, OptimizationStart>;
    backgroundTasks: Array<string | number>;
  }) => {
    const currentUndoHistory = scenarioData ? (undoStacks[String(scenarioData.id)] || []) : [];
    const currentRedoHistory = scenarioData ? (redoStacks[String(scenarioData.id)] || []) : [];
    const activeLaunch = scenarioData ? optimizationStarts[String(scenarioData.id)] : undefined;
    const historyBlocked = Boolean(
      !scenarioData ||
      pendingSaves !== 0 ||
      saveError ||
      (activeLaunch && activeLaunch.phase !== 'rejected') ||
      backgroundTasks.some(task => String(task) === String(scenarioData.id)),
    );
    return {
      undoHistory: currentUndoHistory,
      redoHistory: currentRedoHistory,
      canRevertSaved: !historyBlocked && currentUndoHistory.length > 0,
      canRedoSaved: !historyBlocked && currentRedoHistory.length > 0,
    };
  };

  return {
    consumeNextSaveMeta,
    recordSavedChange,
    clearHistoryForScenario,
    markNextSaveMeta,
    getLatestUndoEntry,
    getLatestRedoEntry,
    revertLastSavedChange,
    redoLastRevertedChange,
    getCurrentState,
  };
}
