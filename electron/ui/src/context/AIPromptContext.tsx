import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { requestAIDataUpdate, requestAIOptimizationDiagnosis } from '../services/app.service';
import { scenarioId as parseScenarioId } from '../services/apiClient';
import { checkAIAvailability } from '../services/ai-settings.service';
import { useApp } from '../AppContext';
import {
  useAIChatThreads,
  type OpenAIPanelOptions,
  type SendChatMessageOptions,
} from '../hooks/useAIChatThreads';
import { isAbortError, sanitizeNotesList, type ScenarioAIChatThread } from '../utils/aiThreads';
import type {
  AIPromptResponse,
  AIPromptUpdatedScenario,
  AIOptimizationDiagnosisResponse,
  ParameterTable,
  ScenarioDataInput,
} from '../types';

export type { OpenAIPanelOptions, ScenarioAIChatThread, SendChatMessageOptions };
export { sanitizeNotesList };

type AIPromptStatus = 'idle' | 'running' | 'success' | 'error';
type AIPromptRequestKind = 'data-update' | 'optimization-diagnosis' | null;

export interface AIPromptContextValue {
  isAvailable: boolean;
  isBackendAvailable: boolean;
  isAIEnabled: boolean;
  setAIEnabled: (enabled: boolean) => void;
  setAvailability: (available: boolean) => void;
  status: AIPromptStatus;
  requestKind: AIPromptRequestKind;
  requestScenarioId: number | null;
  isRunning: boolean;
  response: AIPromptResponse | null;
  diagnosis: AIOptimizationDiagnosisResponse | null;
  updatedScenario: AIPromptUpdatedScenario | null;
  updateNotes: string[];
  questions: string[];
  errorMessage: string | null;
  lastPrompt: string | null;
  runPrompt: (scenarioId: string | number, prompt: string, validationFindings?: unknown) => Promise<void>;
  runOptimizationDiagnosis: (scenarioId: string | number, errorMessage: string) => Promise<void>;
  clearResult: () => void;

  // Interactive side-window & per-scenario chat/staging API
  isPanelOpen: boolean;
  isPanelExpanded: boolean;
  setIsPanelExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  openPanel: (options?: OpenAIPanelOptions) => void;
  closePanel: () => void;
  togglePanel: (options?: OpenAIPanelOptions) => void;
  getThread: (scenarioId: string | number | null | undefined) => ScenarioAIChatThread;
  sendChatMessage: (
    scenarioId: string | number,
    prompt: string,
    baselineDataInput?: ScenarioDataInput | null,
    options?: SendChatMessageOptions,
  ) => Promise<boolean>;
  setThreadValidationFindings: (scenarioId: string | number, findings: unknown) => void;
  updateStagedParameterTable: (
    scenarioId: string | number,
    tableKey: string,
    updatedTable: ParameterTable,
    baselineDataInput?: ScenarioDataInput | null,
    baseRevision?: string | null,
  ) => void;
  invalidateStaleStagedUpdates: (
    scenarioId: string | number,
    currentRevision: string | null | undefined,
  ) => void;
  discardStagedUpdates: (scenarioId: string | number) => void;
  markStagedUpdatesApplied: (scenarioId: string | number, summary?: string, undoEntryId?: string) => boolean;
  appendSystemNotice: (scenarioId: string | number, content: string) => void;
  revertStagedTable: (
    scenarioId: string | number,
    tableKey: string,
    baselineDataInput?: ScenarioDataInput | null,
  ) => void;
  revertStagedSet: (
    scenarioId: string | number,
    setName: string,
    baselineDataInput?: ScenarioDataInput | null,
  ) => void;
  revertStagedCell: (
    scenarioId: string | number,
    tableKey: string,
    rowIdx: number,
    colIdx: number,
    baselineDataInput: ScenarioDataInput,
  ) => void;
  clearConversation: (scenarioId: string | number) => void;
}

const AIPromptContext = createContext<AIPromptContextValue | undefined>(undefined);

const FALLBACK_AI_CONTEXT: Partial<AIPromptContextValue> = {
  isAvailable: false,
  isBackendAvailable: false,
  isAIEnabled: false,
  isPanelOpen: false,
  isPanelExpanded: false,
};

export const useAIPrompt = (): AIPromptContextValue => {
  const ctx = useContext(AIPromptContext);
  if (!ctx) throw new Error('useAIPrompt must be used within an AIPromptProvider');
  return ctx;
};

export const useOptionalAIPrompt = (): Partial<AIPromptContextValue> =>
  useContext(AIPromptContext) ?? FALLBACK_AI_CONTEXT;

interface AIPromptProviderProps {
  children: React.ReactNode;
  defaultAIEnabled?: boolean;
}

export const AIPromptProvider: React.FC<AIPromptProviderProps> = ({
  children,
  defaultAIEnabled = true,
}) => {
  const { port } = useApp();
  const requestVersion = useRef(0);
  const requestPending = useRef(false);
  const activeControllerRef = useRef<AbortController | null>(null);
  const [isBackendAvailable, setIsBackendAvailable] = useState(false);
  const [isAIEnabled, setIsAIEnabled] = useState(defaultAIEnabled);
  const isAvailable = isBackendAvailable && isAIEnabled;
  const availabilityConfigured = useRef(false);

  const [status, setStatus] = useState<AIPromptStatus>('idle');
  const [requestKind, setRequestKind] = useState<AIPromptRequestKind>(null);
  const [requestScenarioId, setRequestScenarioId] = useState<number | null>(null);
  const requestScenarioIdRef = useRef<number | null>(null);
  requestScenarioIdRef.current = requestScenarioId;
  const [response, setResponse] = useState<AIPromptResponse | null>(null);
  const [diagnosis, setDiagnosis] = useState<AIOptimizationDiagnosisResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [updatedScenario, setUpdatedScenario] = useState<AIPromptUpdatedScenario | null>(null);
  const [updateNotes, setUpdateNotes] = useState<string[]>([]);
  const [questions, setQuestions] = useState<string[]>([]);
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    availabilityConfigured.current = false;
    let retry: ReturnType<typeof setTimeout>;
    setIsBackendAvailable(false);
    const checkAvailability = async () => {
      try {
        const available = await checkAIAvailability(port, controller.signal);
        if (!controller.signal.aborted && !availabilityConfigured.current)
          setIsBackendAvailable(available);
      } catch {
        // AI is optional. A failed availability check should stay out of the UI.
        if (!controller.signal.aborted && !availabilityConfigured.current) {
          setIsBackendAvailable(false);
          retry = setTimeout(checkAvailability, 5000);
        }
      }
    };
    checkAvailability();
    return () => {
      controller.abort();
      clearTimeout(retry);
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      requestVersion.current += 1;
      requestPending.current = false;
      requestScenarioIdRef.current = null;
      setRequestScenarioId(null);
      setStatus('idle');
      setRequestKind(null);
    };
  }, [port]);

  const { chatApi, resetForDisable } = useAIChatThreads({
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
  });

  const runRequest = useCallback(async (
    kind: Exclude<AIPromptRequestKind, null>,
    id: string | number,
    text: string,
    validationFindings?: unknown,
  ): Promise<void> => {
    if (!isAvailable || requestPending.current) return;
    requestPending.current = true;
    const version = ++requestVersion.current;
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    setStatus('running');
    setRequestKind(kind);
    requestScenarioIdRef.current = null;
    setRequestScenarioId(null);
    setErrorMessage(null);
    setResponse(null);
    setDiagnosis(null);
    setUpdatedScenario(null);
    setUpdateNotes([]);
    setQuestions([]);
    setLastPrompt(text);

    try {
      const idNumber = parseScenarioId(id);
      requestScenarioIdRef.current = idNumber;
      setRequestScenarioId(idNumber);
      if (kind === 'data-update') {
        const payload = await requestAIDataUpdate(port, idNumber, text, validationFindings, {
          signal: controller.signal,
        });
        if (version !== requestVersion.current) return;
        setResponse(payload);
        if (payload.status === 'error') {
          setErrorMessage(payload.errorMessage || payload.error || 'AI request failed.');
          setQuestions(payload.questions || []);
          setStatus('error');
          return;
        }
        setUpdatedScenario(payload.updatedScenario || null);
        setUpdateNotes(payload.updateNotes || []);
        setQuestions(payload.questions || []);
      } else {
        const payload = await requestAIOptimizationDiagnosis(port, idNumber, text, controller.signal);
        if (version !== requestVersion.current) return;
        setDiagnosis(payload);
        if (payload.status === 'error') {
          setErrorMessage(payload.errorMessage || payload.error || 'AI diagnosis request failed.');
          setStatus('error');
          return;
        }
      }
      setStatus('success');
    } catch (error) {
      if (isAbortError(error) || version !== requestVersion.current) return;
      setErrorMessage(error instanceof Error ? error.message : 'Unable to complete AI request.');
      setStatus('error');
    } finally {
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      if (version === requestVersion.current) requestPending.current = false;
    }
  }, [isAvailable, port]);

  const runPrompt = useCallback(
    (id: string | number, prompt: string, validationFindings?: unknown): Promise<void> =>
      runRequest('data-update', id, prompt, validationFindings),
    [runRequest],
  );
  const runOptimizationDiagnosis = useCallback(
    (id: string | number, message: string): Promise<void> =>
      runRequest('optimization-diagnosis', id, message),
    [runRequest],
  );

  const clearResult = useCallback((): void => {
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
    setDiagnosis(null);
    setUpdatedScenario(null);
    setUpdateNotes([]);
    setQuestions([]);
    setLastPrompt(null);
  }, []);

  const setAvailability = useCallback((available: boolean) => {
    availabilityConfigured.current = true;
    setIsBackendAvailable(available);
    if (!available) {
      clearResult();
      resetForDisable();
    }
  }, [clearResult, resetForDisable]);

  const setAIEnabled = useCallback((enabled: boolean): void => {
    setIsAIEnabled(enabled);
    if (!enabled) {
      clearResult();
      resetForDisable();
    }
  }, [clearResult, resetForDisable]);

  const value = useMemo(
    () => ({
      isAvailable,
      isBackendAvailable,
      isAIEnabled,
      setAIEnabled,
      setAvailability,
      status,
      requestKind,
      requestScenarioId,
      isRunning: status === 'running',
      response,
      diagnosis,
      updatedScenario,
      updateNotes,
      questions,
      errorMessage,
      lastPrompt,
      runPrompt,
      runOptimizationDiagnosis,
      clearResult,
      ...chatApi,
    }),
    [
      isAvailable,
      isBackendAvailable,
      isAIEnabled,
      setAIEnabled,
      setAvailability,
      status,
      requestKind,
      requestScenarioId,
      response,
      diagnosis,
      updatedScenario,
      updateNotes,
      questions,
      errorMessage,
      lastPrompt,
      runPrompt,
      runOptimizationDiagnosis,
      clearResult,
      chatApi,
    ],
  );

  return <AIPromptContext.Provider value={value}>{children}</AIPromptContext.Provider>;
};
