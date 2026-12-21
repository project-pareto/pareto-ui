import { scenarioId as parseScenarioId } from '../services/apiClient';
import type {
  AIChatHistoryEntry,
  AIChatMessage,
  AIPromptResponse,
  AIPromptUpdatedScenario,
  ParameterTable,
  Scenario,
  ScenarioDataInput,
} from '../types';
import {
  buildPreviewScenario,
  computeAIDiff,
  findBaselineRowIndex,
  getTableDimensionCount,
  isBlankCell,
  mergeStagedScenario,
  pruneStagedScenario,
} from './aiStaging';

export interface ScenarioAIChatThread {
  messages: AIChatMessage[];
  stagedScenario: AIPromptUpdatedScenario | null;
  stagedBaseRevision: string | null;
  validationFindings: unknown;
}

export const MAX_THREAD_MESSAGES = 100;
export const MAX_PROMPT_HISTORY_ENTRIES = 20;

export const EMPTY_THREAD: ScenarioAIChatThread = {
  messages: [],
  stagedScenario: null,
  stagedBaseRevision: null,
  validationFindings: null,
};

export const makeMessageId = (): string =>
  `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const isAbortError = (error: unknown): boolean =>
  Boolean(
    error &&
      typeof error === 'object' &&
      (('name' in error && (error as { name?: string }).name === 'AbortError') ||
        ('code' in error && (error as { code?: string }).code === 'aborted')),
  );

export const safeParseId = (id: string | number | null | undefined): number | null => {
  if (id === null || id === undefined || id === '') return null;
  try {
    return parseScenarioId(id);
  } catch {
    return null;
  }
};

export function sanitizeNotesList(notes: string[] | undefined): string[] {
  if (!notes || !notes.length) return [];
  const stripPrefix = (note: string): string =>
    note
      .replace(/df_parameters\[['"]([^'"]+)['"]\]/g, '$1')
      .replace(/df_parameters\./g, '');
  const bullets: string[] = [];
  notes.forEach(note => {
    stripPrefix(note)
      .split(/\n+/)
      .forEach(line => {
        const cleaned = line.trim().replace(/^[-*•]\s+/, '').trim();
        if (cleaned) bullets.push(cleaned);
      });
  });
  return bullets;
}

export const buildPriorHistory = (messages: AIChatMessage[]): AIChatHistoryEntry[] =>
  messages
    .filter(msg => msg.status !== 'applied')
    .slice(-MAX_PROMPT_HISTORY_ENTRIES)
    .map(msg => ({
      role: msg.role,
      content: [
        msg.content,
        ...(msg.updateNotes || []),
        ...(msg.questions?.length
          ? ['Questions asked:', ...msg.questions.map((q, idx) => `${idx + 1}. ${q}`)]
          : []),
      ]
        .filter(Boolean)
        .join('\n'),
    }));

export const buildAssistantChatMessage = (
  payload: AIPromptResponse,
  baseStaged: AIPromptUpdatedScenario | null,
  baselineDataInput?: ScenarioDataInput | null,
): AIChatMessage => {
  const workingBaseline =
    baseStaged && baselineDataInput
      ? buildPreviewScenario({ data_input: baselineDataInput } as Scenario, baseStaged)?.data_input
      : baselineDataInput;
  const turnDiff = payload.updatedScenario
    ? computeAIDiff(workingBaseline, payload.updatedScenario)
    : null;
  const changedTables = turnDiff
    ? Object.values(turnDiff.changedTables).map(t => ({
        name: t.tableKey,
        cellCount: t.changedCellCount,
      }))
    : [];
  const changedSets = turnDiff ? turnDiff.changedSets.map(s => s.name) : [];

  const cleanedNotes = sanitizeNotesList(payload.updateNotes);
  const replyContent =
    payload.reply ||
    cleanedNotes[0] ||
    (changedTables.length > 0
      ? `Staged updates in ${changedTables.map(t => t.name).join(', ')}. Click any table below or in the left sidebar to inspect the highlighted fields.`
      : payload.questions?.length
        ? 'I need a quick clarification before updating those fields:'
        : 'Reviewed scenario.');
  const remainingNotes = payload.reply ? cleanedNotes : cleanedNotes.slice(1);

  return {
    id: makeMessageId(),
    role: 'assistant',
    status: 'success',
    content: replyContent,
    updateNotes: remainingNotes.length > 0 ? remainingNotes : undefined,
    questions: payload.questions && payload.questions.length > 0 ? payload.questions : undefined,
    changedTables: changedTables.length > 0 ? changedTables : undefined,
    changedSets: changedSets.length > 0 ? changedSets : undefined,
    timestamp: new Date().toISOString(),
  };
};

export const applyStagedTableEdit = (
  staged: AIPromptUpdatedScenario | null,
  tableKey: string,
  clonedTable: ParameterTable,
  baselineDataInput?: ScenarioDataInput | null,
): AIPromptUpdatedScenario | null =>
  pruneStagedScenario(
    baselineDataInput,
    mergeStagedScenario(staged, { df_parameters: { [tableKey]: clonedTable } }),
  );

export const applyStagedTableRevert = (
  staged: AIPromptUpdatedScenario | null,
  tableKey: string,
  baselineDataInput?: ScenarioDataInput | null,
): AIPromptUpdatedScenario | null | undefined => {
  if (!staged?.df_parameters || !(tableKey in staged.df_parameters)) return undefined;
  const nextStaged = JSON.parse(JSON.stringify(staged)) as AIPromptUpdatedScenario;
  if (nextStaged.df_parameters) {
    delete nextStaged.df_parameters[tableKey];
    if (Object.keys(nextStaged.df_parameters).length === 0) {
      delete nextStaged.df_parameters;
    }
  }
  return pruneStagedScenario(baselineDataInput, nextStaged);
};

export const applyStagedSetRevert = (
  staged: AIPromptUpdatedScenario | null,
  setName: string,
  baselineDataInput?: ScenarioDataInput | null,
): AIPromptUpdatedScenario | null | undefined => {
  if (!staged?.df_sets || !(setName in staged.df_sets)) return undefined;
  const nextStaged = JSON.parse(JSON.stringify(staged)) as AIPromptUpdatedScenario;
  if (nextStaged.df_sets) {
    delete nextStaged.df_sets[setName];
    if (Object.keys(nextStaged.df_sets).length === 0) {
      delete nextStaged.df_sets;
    }
  }
  return pruneStagedScenario(baselineDataInput, nextStaged);
};

export const applyStagedCellRevert = (
  staged: AIPromptUpdatedScenario | null,
  tableKey: string,
  rowIdx: number,
  colIdx: number,
  baselineDataInput: ScenarioDataInput,
): AIPromptUpdatedScenario | null | undefined => {
  if (!staged?.df_parameters?.[tableKey]) return undefined;
  const nextStaged = JSON.parse(JSON.stringify(staged)) as AIPromptUpdatedScenario;
  const stagedTable = nextStaged.df_parameters?.[tableKey] as ParameterTable | undefined;
  if (!stagedTable) return undefined;
  const colNames = Object.keys(stagedTable);
  const colName = colNames[colIdx];
  if (!colName || !Array.isArray(stagedTable[colName])) return undefined;
  const savedTable = baselineDataInput.df_parameters?.[tableKey] as ParameterTable | undefined;
  const baselineRowIdx = findBaselineRowIndex(savedTable, stagedTable, rowIdx);
  const savedVal = baselineRowIdx !== null ? savedTable?.[colName]?.[baselineRowIdx] : undefined;
  stagedTable[colName][rowIdx] =
    savedVal !== undefined ? JSON.parse(JSON.stringify(savedVal)) : '';

  const dimCount = getTableDimensionCount(colNames);
  const valueCols = colNames.slice(dimCount);
  const totalRows =
    colNames[0] && Array.isArray(stagedTable[colNames[0]]) ? stagedTable[colNames[0]].length : 0;
  if (valueCols.length > 0 && totalRows > 0) {
    const keepRows: number[] = [];
    for (let r = 0; r < totalRows; r += 1) {
      const matchedSavedRow = findBaselineRowIndex(savedTable, stagedTable, r);
      if (matchedSavedRow !== null || valueCols.some(col => !isBlankCell(stagedTable[col]?.[r]))) {
        keepRows.push(r);
      }
    }
    if (keepRows.length !== totalRows) {
      for (const col of colNames) {
        if (Array.isArray(stagedTable[col])) {
          stagedTable[col] = keepRows.map(r => stagedTable[col][r]);
        }
      }
    }
  }
  return pruneStagedScenario(baselineDataInput, nextStaged);
};

/** Build the default AI chat prompt for resolving or reviewing scenario validation findings. */
export const buildValidationAIPrompt = (
  hasErrors: boolean,
  validation: { warning_count?: number; issues?: Array<{ severity?: string }> },
): string => {
  const hasWarnings =
    (validation.warning_count ?? 0) > 0 ||
    (validation.issues || []).some(issue => issue.severity === 'warning');
  if (hasErrors) {
    return 'Fix the validation issues in this scenario using reasonable defaults and explain what you changed.';
  }
  if (hasWarnings) {
    return 'Review my scenario inputs and validation assumptions, check for potential bottlenecks or unusual values, and let me know if anything should be adjusted.';
  }
  return 'Review my scenario inputs, check capacities and forecasts for any potential bottlenecks or unusual assumptions, and summarize your findings.';
};
