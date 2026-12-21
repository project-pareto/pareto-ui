import React, { useCallback, useMemo, useRef, useState } from 'react';
import { requestAIDataUpdate } from '../services/app.service';
import { scenarioId as parseScenarioId } from '../services/apiClient';
import { mergeStagedScenario, pruneStagedScenario } from '../utils/aiStaging';
import {
  applyStagedCellRevert,
  applyStagedSetRevert,
  applyStagedTableEdit,
  applyStagedTableRevert,
  buildAssistantChatMessage,
  buildPriorHistory,
  EMPTY_THREAD,
  isAbortError,
  makeMessageId,
  MAX_THREAD_MESSAGES,
  safeParseId,
  type ScenarioAIChatThread,
} from '../utils/aiThreads';
import type {
  AIChatMessage,
  AIPromptResponse,
  AIPromptUpdatedScenario,
  ParameterTable,
  ScenarioDataInput,
} from '../types';

export interface OpenAIPanelOptions {
  scenarioId?: string | number | null;
  validationFindings?: unknown;
  revalidateOnApply?: boolean;
}

export interface SendChatMessageOptions {
  validationFindings?: unknown;
  revalidateOnApply?: boolean;
  baseRevision?: string | null;
}

interface UseAIChatThreadsArgs {
  port: number;
  isAvailable: boolean;
  requestVersion: React.MutableRefObject<number>;
  requestPending: React.MutableRefObject<boolean>;
  activeControllerRef: React.MutableRefObject<AbortController | null>;
  requestScenarioIdRef: React.MutableRefObject<number | null>;
  setStatus: (status: 'idle' | 'running' | 'success' | 'error') => void;
  setRequestKind: (kind: 'data-update' | 'optimization-diagnosis' | null) => void;
  setRequestScenarioId: (id: number | null) => void;
  setErrorMessage: (msg: string | null) => void;
  setResponse: (res: AIPromptResponse | null) => void;
  setUpdatedScenario: (staged: AIPromptUpdatedScenario | null) => void;
  setUpdateNotes: (notes: string[]) => void;
  setQuestions: (questions: string[]) => void;
  setLastPrompt: (prompt: string | null) => void;
}

/** Per-scenario AI chat thread history, panel visibility, and staged-edit mutation hook. */
export function useAIChatThreads({
  port,
  isAvailable,
  requestVersion,
  requestPending,
  activeControllerRef,
  requestScenarioIdRef,
  setStatus,
  setRequestKind,
  setRequestScenarioId,
  setErrorMessage,
  setResponse,
  setUpdatedScenario,
  setUpdateNotes,
  setQuestions,
  setLastPrompt,
}: UseAIChatThreadsArgs) {
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const isPanelOpenRef = useRef(false);
  isPanelOpenRef.current = isPanelOpen;
  const [isPanelExpanded, setIsPanelExpanded] = useState(false);
  const [threads, setThreads] = useState<Record<number, ScenarioAIChatThread>>({});
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const revalidateFlagsRef = useRef<Record<number, boolean>>({});

  const updateThread = useCallback(
    (idNum: number, updater: (prev: ScenarioAIChatThread) => ScenarioAIChatThread) => {
      setThreads(prev => {
        const current = prev[idNum] || EMPTY_THREAD;
        const nextThread = updater(current);
        if (nextThread === current) return prev;
        const cappedThread =
          nextThread.messages.length > MAX_THREAD_MESSAGES
            ? { ...nextThread, messages: nextThread.messages.slice(-MAX_THREAD_MESSAGES) }
            : nextThread;
        const next = { ...prev, [idNum]: cappedThread };
        threadsRef.current = next;
        return next;
      });
    },
    [],
  );

  const getThread = useCallback(
    (scenarioId: string | number | null | undefined): ScenarioAIChatThread => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return EMPTY_THREAD;
      return threads[idNum] || EMPTY_THREAD;
    },
    [threads],
  );

  const setThreadValidationFindings = useCallback(
    (scenarioId: string | number, findings: unknown) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return;
      updateThread(idNum, prev => ({ ...prev, validationFindings: findings ?? null }));
    },
    [updateThread],
  );

  const openPanel = useCallback(
    (options?: OpenAIPanelOptions) => {
      if (options?.scenarioId !== undefined && options.scenarioId !== null) {
        const idNum = safeParseId(options.scenarioId);
        if (idNum !== null) {
          if (options.validationFindings !== undefined) {
            updateThread(idNum, prev => ({
              ...prev,
              validationFindings: options.validationFindings,
            }));
          }
          if (options.revalidateOnApply !== undefined) {
            revalidateFlagsRef.current[idNum] = options.revalidateOnApply;
          }
        }
      }
      isPanelOpenRef.current = true;
      setIsPanelOpen(true);
    },
    [updateThread],
  );

  const closePanel = useCallback(() => {
    isPanelOpenRef.current = false;
    setIsPanelOpen(false);
  }, []);

  const togglePanel = useCallback(
    (options?: OpenAIPanelOptions) => {
      const next = !isPanelOpenRef.current;
      if (next && options?.scenarioId !== undefined && options.scenarioId !== null) {
        const idNum = safeParseId(options.scenarioId);
        if (idNum !== null) {
          if (options.validationFindings !== undefined) {
            updateThread(idNum, current => ({
              ...current,
              validationFindings: current.validationFindings ?? options.validationFindings,
            }));
          }
          if (options.revalidateOnApply !== undefined) {
            revalidateFlagsRef.current[idNum] = options.revalidateOnApply;
          }
        }
      }
      isPanelOpenRef.current = next;
      setIsPanelOpen(next);
    },
    [updateThread],
  );

  const sendChatMessage = useCallback(async (
    id: string | number,
    prompt: string,
    baselineDataInput?: ScenarioDataInput | null,
    options?: SendChatMessageOptions,
  ): Promise<boolean> => {
    if (!isAvailable || requestPending.current) return false;
    const trimmed = prompt.trim();
    if (!trimmed) return false;

    let idNumber: number;
    try {
      idNumber = parseScenarioId(id);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Invalid scenario ID.');
      setStatus('error');
      return false;
    }

    if (options?.revalidateOnApply !== undefined) {
      revalidateFlagsRef.current[idNumber] = options.revalidateOnApply;
    }

    const existingThread = threadsRef.current[idNumber] || EMPTY_THREAD;
    const effectiveValidationFindings =
      options?.validationFindings !== undefined
        ? options.validationFindings
        : existingThread.validationFindings;
    const priorHistory = buildPriorHistory(existingThread.messages);
    const initialStaged =
      options?.baseRevision &&
      existingThread.stagedBaseRevision &&
      existingThread.stagedBaseRevision !== options.baseRevision
        ? null
        : existingThread.stagedScenario;

    const userMsg: AIChatMessage = {
      id: makeMessageId(),
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };
    updateThread(idNumber, prev => ({
      ...prev,
      validationFindings: null,
      messages: [...prev.messages, userMsg],
    }));

    requestPending.current = true;
    const version = ++requestVersion.current;
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    setStatus('running');
    setRequestKind('data-update');
    requestScenarioIdRef.current = idNumber;
    setRequestScenarioId(idNumber);
    setErrorMessage(null);
    setResponse(null);
    setUpdatedScenario(null);
    setUpdateNotes([]);
    setQuestions([]);
    setLastPrompt(trimmed);

    try {
      const payload = await requestAIDataUpdate(
        port,
        idNumber,
        trimmed,
        effectiveValidationFindings ?? undefined,
        {
          conversationHistory: priorHistory,
          stagedUpdates: initialStaged,
          signal: controller.signal,
        },
      );
      if (version !== requestVersion.current) return false;
      setResponse(payload);

      if (payload.status === 'error') {
        const msg = payload.errorMessage || payload.error || 'AI request failed.';
        setErrorMessage(msg);
        setQuestions(payload.questions || []);
        setStatus('error');
        updateThread(idNumber, prev => ({
          ...prev,
          messages: [
            ...prev.messages,
            {
              id: makeMessageId(),
              role: 'assistant',
              status: 'error',
              content: msg,
              questions: payload.questions,
              timestamp: new Date().toISOString(),
            },
          ],
        }));
        return true;
      }

      const latestThread = threadsRef.current[idNumber] || EMPTY_THREAD;
      const baseStaged =
        options?.baseRevision &&
        latestThread.stagedBaseRevision &&
        latestThread.stagedBaseRevision !== options.baseRevision
          ? null
          : latestThread.stagedScenario;
      const nextStaged = pruneStagedScenario(
        baselineDataInput,
        mergeStagedScenario(baseStaged, payload.updatedScenario),
      );
      setUpdatedScenario(nextStaged);
      setUpdateNotes(payload.updateNotes || []);
      setQuestions(payload.questions || []);
      setStatus('success');

      const assistantMsg = buildAssistantChatMessage(payload, baseStaged, baselineDataInput);

      updateThread(idNumber, prev => {
        const prevBaseStaged =
          options?.baseRevision &&
          prev.stagedBaseRevision &&
          prev.stagedBaseRevision !== options.baseRevision
            ? null
            : prev.stagedScenario;
        const mergedPrev = pruneStagedScenario(
          baselineDataInput,
          mergeStagedScenario(prevBaseStaged, payload.updatedScenario),
        );
        return {
          ...prev,
          stagedScenario: mergedPrev,
          stagedBaseRevision: mergedPrev
            ? (options?.baseRevision ?? prev.stagedBaseRevision ?? null)
            : null,
          messages: [...prev.messages, assistantMsg],
        };
      });
      return true;
    } catch (error) {
      if (isAbortError(error) || version !== requestVersion.current) return false;
      const msg = error instanceof Error ? error.message : 'Unable to complete AI request.';
      setErrorMessage(msg);
      setStatus('error');
      updateThread(idNumber, prev => ({
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: makeMessageId(),
            role: 'assistant',
            status: 'error',
            content: msg,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
      return true;
    } finally {
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      if (version === requestVersion.current) requestPending.current = false;
    }
  }, [
    isAvailable,
    port,
    updateThread,
    requestPending,
    requestVersion,
    activeControllerRef,
    setStatus,
    setRequestKind,
    setRequestScenarioId,
    setErrorMessage,
    setResponse,
    setUpdatedScenario,
    setUpdateNotes,
    setQuestions,
    setLastPrompt,
  ]);

  const updateStagedParameterTable = useCallback(
    (
      scenarioId: string | number,
      tableKey: string,
      updatedTable: ParameterTable,
      baselineDataInput?: ScenarioDataInput | null,
      baseRevision?: string | null,
    ) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return;
      const clonedTable = JSON.parse(JSON.stringify(updatedTable)) as ParameterTable;
      const snapshot = threadsRef.current[idNum] || EMPTY_THREAD;
      const expectedPruned = applyStagedTableEdit(snapshot.stagedScenario, tableKey, clonedTable, baselineDataInput);
      updateThread(idNum, prev => {
        const pruned = applyStagedTableEdit(prev.stagedScenario, tableKey, clonedTable, baselineDataInput);
        if (!pruned) delete revalidateFlagsRef.current[idNum];
        return {
          ...prev,
          stagedScenario: pruned,
          stagedBaseRevision: pruned ? (prev.stagedBaseRevision ?? baseRevision ?? null) : null,
        };
      });
      if (requestScenarioIdRef.current === idNum) {
        setUpdatedScenario(expectedPruned);
      }
    },
    [updateThread, requestScenarioIdRef, setUpdatedScenario],
  );

  const invalidateStaleStagedUpdates = useCallback(
    (scenarioId: string | number, currentRevision: string | null | undefined) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null || !currentRevision) return;
      const snapshot = threadsRef.current[idNum];
      if (!snapshot?.stagedScenario || !snapshot.stagedBaseRevision || snapshot.stagedBaseRevision === currentRevision) {
        return;
      }
      delete revalidateFlagsRef.current[idNum];
      updateThread(idNum, prev => {
        if (!prev.stagedScenario || !prev.stagedBaseRevision || prev.stagedBaseRevision === currentRevision) {
          return prev;
        }
        return {
          ...prev,
          stagedScenario: null,
          stagedBaseRevision: null,
          messages: [
            ...prev.messages,
            {
              id: makeMessageId(),
              role: 'assistant',
              status: 'applied',
              content: 'Cleared staged AI edits because scenario inputs were updated elsewhere.',
              timestamp: new Date().toISOString(),
            },
          ],
        };
      });
      if (requestScenarioIdRef.current === idNum) {
        setUpdatedScenario(null);
      }
    },
    [updateThread, requestScenarioIdRef, setUpdatedScenario],
  );

  const discardStagedUpdates = useCallback(
    (scenarioId: string | number) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return;
      delete revalidateFlagsRef.current[idNum];
      updateThread(idNum, prev => ({
        ...prev,
        stagedScenario: null,
        stagedBaseRevision: null,
      }));
      if (requestScenarioIdRef.current === idNum) {
        setUpdatedScenario(null);
      }
    },
    [updateThread, requestScenarioIdRef, setUpdatedScenario],
  );

  const markStagedUpdatesApplied = useCallback(
    (scenarioId: string | number, summary?: string, undoEntryId?: string): boolean => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return false;
      const shouldRevalidate = Boolean(revalidateFlagsRef.current[idNum]);
      revalidateFlagsRef.current[idNum] = false;
      updateThread(idNum, prev => ({
        ...prev,
        stagedScenario: null,
        stagedBaseRevision: null,
        validationFindings: null,
        messages: [
          ...prev.messages,
          {
            id: makeMessageId(),
            role: 'assistant',
            status: 'applied',
            ...(undoEntryId ? { undoEntryId } : {}),
            content: summary || 'Applied staged AI changes to the scenario.',
            timestamp: new Date().toISOString(),
          },
        ],
      }));
      if (requestScenarioIdRef.current === idNum) {
        setUpdatedScenario(null);
      }
      return shouldRevalidate;
    },
    [updateThread, requestScenarioIdRef, setUpdatedScenario],
  );

  const appendSystemNotice = useCallback(
    (scenarioId: string | number, content: string) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null || !content.trim()) return;
      updateThread(idNum, prev => ({
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: makeMessageId(),
            role: 'assistant',
            status: 'applied',
            content,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    },
    [updateThread],
  );

  const revertStagedTable = useCallback(
    (
      scenarioId: string | number,
      tableKey: string,
      baselineDataInput?: ScenarioDataInput | null,
    ) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return;
      const snapshot = threadsRef.current[idNum];
      const expectedPruned = snapshot ? applyStagedTableRevert(snapshot.stagedScenario, tableKey, baselineDataInput) : undefined;
      updateThread(idNum, prev => {
        const pruned = applyStagedTableRevert(prev.stagedScenario, tableKey, baselineDataInput);
        if (pruned === undefined) return prev;
        if (!pruned) delete revalidateFlagsRef.current[idNum];
        return {
          ...prev,
          stagedScenario: pruned,
          stagedBaseRevision: pruned ? prev.stagedBaseRevision : null,
        };
      });
      if (requestScenarioIdRef.current === idNum && expectedPruned !== undefined) {
        setUpdatedScenario(expectedPruned);
      }
    },
    [updateThread, requestScenarioIdRef, setUpdatedScenario],
  );

  const revertStagedSet = useCallback(
    (
      scenarioId: string | number,
      setName: string,
      baselineDataInput?: ScenarioDataInput | null,
    ) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return;
      const snapshot = threadsRef.current[idNum];
      const expectedPruned = snapshot ? applyStagedSetRevert(snapshot.stagedScenario, setName, baselineDataInput) : undefined;
      updateThread(idNum, prev => {
        const pruned = applyStagedSetRevert(prev.stagedScenario, setName, baselineDataInput);
        if (pruned === undefined) return prev;
        if (!pruned) delete revalidateFlagsRef.current[idNum];
        return {
          ...prev,
          stagedScenario: pruned,
          stagedBaseRevision: pruned ? prev.stagedBaseRevision : null,
        };
      });
      if (requestScenarioIdRef.current === idNum && expectedPruned !== undefined) {
        setUpdatedScenario(expectedPruned);
      }
    },
    [updateThread, requestScenarioIdRef, setUpdatedScenario],
  );

  const revertStagedCell = useCallback(
    (
      scenarioId: string | number,
      tableKey: string,
      rowIdx: number,
      colIdx: number,
      baselineDataInput: ScenarioDataInput,
    ) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return;
      const snapshot = threadsRef.current[idNum];
      const expectedPruned = snapshot
        ? applyStagedCellRevert(snapshot.stagedScenario, tableKey, rowIdx, colIdx, baselineDataInput)
        : undefined;
      updateThread(idNum, prev => {
        const pruned = applyStagedCellRevert(prev.stagedScenario, tableKey, rowIdx, colIdx, baselineDataInput);
        if (pruned === undefined) return prev;
        if (!pruned) delete revalidateFlagsRef.current[idNum];
        return {
          ...prev,
          stagedScenario: pruned,
          stagedBaseRevision: pruned ? prev.stagedBaseRevision : null,
        };
      });
      if (requestScenarioIdRef.current === idNum && expectedPruned !== undefined) {
        setUpdatedScenario(expectedPruned);
      }
    },
    [updateThread, requestScenarioIdRef, setUpdatedScenario],
  );

  const clearConversation = useCallback(
    (scenarioId: string | number) => {
      const idNum = safeParseId(scenarioId);
      if (idNum === null) return;
      delete revalidateFlagsRef.current[idNum];
      setThreads(prev => {
        if (!(idNum in prev)) return prev;
        const next = { ...prev };
        delete next[idNum];
        threadsRef.current = next;
        return next;
      });
      if (requestScenarioIdRef.current === idNum) {
        activeControllerRef.current?.abort();
        activeControllerRef.current = null;
        requestVersion.current += 1;
        requestPending.current = false;
        requestScenarioIdRef.current = null;
        setRequestScenarioId(null);
        setStatus('idle');
        setRequestKind(null);
        setErrorMessage(null);
        setResponse(null);
        setUpdatedScenario(null);
        setUpdateNotes([]);
        setQuestions([]);
        setLastPrompt(null);
      }
    },
    [
      requestScenarioIdRef,
      activeControllerRef,
      requestVersion,
      requestPending,
      setRequestScenarioId,
      setStatus,
      setRequestKind,
      setErrorMessage,
      setResponse,
      setUpdatedScenario,
      setUpdateNotes,
      setQuestions,
      setLastPrompt,
    ],
  );

  const resetForDisable = useCallback(() => {
    isPanelOpenRef.current = false;
    setIsPanelOpen(false);
    revalidateFlagsRef.current = {};
    setThreads(prev => {
      const next: Record<number, ScenarioAIChatThread> = {};
      let changed = false;
      Object.entries(prev).forEach(([key, thread]) => {
        const idNum = Number(key);
        if (thread.stagedScenario || thread.stagedBaseRevision) {
          changed = true;
          next[idNum] = { ...thread, stagedScenario: null, stagedBaseRevision: null };
        } else {
          next[idNum] = thread;
        }
      });
      if (!changed) return prev;
      threadsRef.current = next;
      return next;
    });
  }, []);

  const chatApi = useMemo(
    () => ({
      isPanelOpen,
      isPanelExpanded,
      setIsPanelExpanded,
      openPanel,
      closePanel,
      togglePanel,
      getThread,
      sendChatMessage,
      setThreadValidationFindings,
      updateStagedParameterTable,
      invalidateStaleStagedUpdates,
      discardStagedUpdates,
      markStagedUpdatesApplied,
      appendSystemNotice,
      revertStagedTable,
      revertStagedSet,
      revertStagedCell,
      clearConversation,
    }),
    [
      isPanelOpen,
      isPanelExpanded,
      openPanel,
      closePanel,
      togglePanel,
      getThread,
      sendChatMessage,
      setThreadValidationFindings,
      updateStagedParameterTable,
      invalidateStaleStagedUpdates,
      discardStagedUpdates,
      markStagedUpdatesApplied,
      appendSystemNotice,
      revertStagedTable,
      revertStagedSet,
      revertStagedCell,
      clearConversation,
    ],
  );

  return { chatApi, resetForDisable };
}
