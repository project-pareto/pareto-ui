import type {
  AIPromptUpdatedScenario,
  DfParameters,
  DfSets,
  ParameterTable,
  Scenario,
  ScenarioDataInput,
} from '../types';

export interface AICellChange {
  before: unknown;
  after: unknown;
}

export interface TableAIDiff {
  tableKey: string;
  changedCells: Record<string, AICellChange>;
  changedCellCount: number;
  changedRowCount: number;
  deletedRowCount: number;
  deletedRowKeys: string[];
  droppedColumns: string[];
  nonTabular: boolean;
}

export interface SetAIDiff {
  name: string;
  before: string[];
  after: string[];
}

export interface ScenarioAIDiff {
  changedTables: Record<string, TableAIDiff>;
  changedSets: SetAIDiff[];
  totalChangedTables: number;
  totalChangedCells: number;
  hasStagedChanges: boolean;
}

const cloneValue = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const INDEX_HEADER_NAMES = new Set([
  'productionpads',
  'completionspads',
  'networknodes',
  'swdsites',
  'storagesites',
  'treatmentsites',
  'externalwatersources',
  'reuseoptions',
  'pipelinediameters',
  'storagecapacities',
  'treatmentcapacities',
  'injectioncapacities',
  'treatmenttechnologies',
  'waterqualitycomponents',
  'airemissionscomponents',
  'timeperiods',
  'nodes',
  'pads',
  'index',
  'time',
  'quantity',
  'freshwatersources',
]);

export function isBlankCell(value: unknown): boolean {
  return value === '' || value === null || value === undefined;
}

export function getTableDimensionCount(headers: string[]): number {
  if (headers.length <= 1) return headers.length;
  let count = 0;
  for (const header of headers) {
    const base = String(header).split('.')[0].toLowerCase();
    if (!INDEX_HEADER_NAMES.has(base)) break;
    count += 1;
  }
  return Math.min(Math.max(1, count), Math.max(1, headers.length - 1));
}

export function formatDiffCell(value: unknown): string {
  if (value === '' || value === null || value === undefined) return 'blank';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function getTableRowKey(
  table: ParameterTable,
  indexCols: string[],
  rowIdx: number,
): string {
  return JSON.stringify(indexCols.map(col => table[col]?.[rowIdx] ?? ''));
}

export function canMatchTableByKeys(
  prevTable: ParameterTable | undefined,
  nextTable: ParameterTable,
): {
  indexCols: string[];
  prevRowByKey: Map<string, number>;
  nextRowKeys: string[];
  prevRowCount: number;
  nextRowCount: number;
} | null {
  if (!prevTable) return null;
  const nextCols = Object.keys(nextTable);
  if (nextCols.length === 0) return null;
  const dimCount = getTableDimensionCount(nextCols);
  const indexCols = nextCols.slice(0, dimCount);
  if (
    indexCols.length === 0 ||
    indexCols.some(col => !Array.isArray(prevTable[col]) || !Array.isArray(nextTable[col]))
  ) {
    return null;
  }
  const prevRowCount = (prevTable[indexCols[0]] || []).length;
  const nextRowCount = (nextTable[indexCols[0]] || []).length;
  if (
    indexCols.some(
      col =>
        (prevTable[col] || []).length !== prevRowCount ||
        (nextTable[col] || []).length !== nextRowCount,
    )
  ) {
    return null;
  }
  const prevRowByKey = new Map<string, number>();
  for (let r = 0; r < prevRowCount; r += 1) {
    const key = getTableRowKey(prevTable, indexCols, r);
    if (prevRowByKey.has(key)) return null;
    prevRowByKey.set(key, r);
  }
  const seenNext = new Set<string>();
  const nextRowKeys: string[] = [];
  for (let r = 0; r < nextRowCount; r += 1) {
    const key = getTableRowKey(nextTable, indexCols, r);
    if (seenNext.has(key)) return null;
    seenNext.add(key);
    nextRowKeys.push(key);
  }
  return { indexCols, prevRowByKey, nextRowKeys, prevRowCount, nextRowCount };
}

export function findBaselineRowIndex(
  savedTable: ParameterTable | undefined,
  stagedTable: ParameterTable,
  stagedRowIdx: number,
): number | null {
  if (!savedTable) return null;
  const matched = canMatchTableByKeys(savedTable, stagedTable);
  if (matched) {
    const key = matched.nextRowKeys[stagedRowIdx];
    if (key === undefined) return null;
    return matched.prevRowByKey.get(key) ?? null;
  }
  const firstCol = Object.keys(savedTable)[0];
  const savedLen = firstCol && Array.isArray(savedTable[firstCol]) ? savedTable[firstCol].length : 0;
  return stagedRowIdx < savedLen ? stagedRowIdx : null;
}

/**
 * Merges a new AI turn's partial updatedScenario onto any existing staged
 * updates for the scenario, keeping previously staged tables/sets unless the
 * new turn updates them.
 */
export function mergeStagedScenario(
  current: AIPromptUpdatedScenario | null | undefined,
  incoming: AIPromptUpdatedScenario | null | undefined,
): AIPromptUpdatedScenario | null {
  if (!incoming) return current ? cloneValue(current) : null;
  const base: AIPromptUpdatedScenario = current ? cloneValue(current) : {};
  const nextPatch = cloneValue(incoming);

  const merged: AIPromptUpdatedScenario = {};
  if (base.df_sets || nextPatch.df_sets) {
    merged.df_sets = {
      ...(base.df_sets || {}),
      ...(nextPatch.df_sets || {}),
    };
  }
  if (base.df_parameters || nextPatch.df_parameters) {
    merged.df_parameters = {
      ...(base.df_parameters || {}),
      ...(nextPatch.df_parameters || {}),
    };
  }
  return Object.keys(merged).length > 0 ? merged : null;
}

/**
 * Removes staged tables/sets that match the saved baseline and returns null
 * when no actual changes remain.
 */
export function pruneStagedScenario(
  baseline: ScenarioDataInput | null | undefined,
  staged: AIPromptUpdatedScenario | null | undefined,
): AIPromptUpdatedScenario | null {
  if (!staged) return null;
  const next: AIPromptUpdatedScenario = {};
  if (staged.df_sets && typeof staged.df_sets === 'object') {
    const nextSets: DfSets = {};
    for (const [setName, setVal] of Object.entries(staged.df_sets)) {
      if (!Array.isArray(setVal)) continue;
      if (!baseline) {
        nextSets[setName] = cloneValue(setVal);
        continue;
      }
      const savedSet = Array.isArray(baseline.df_sets?.[setName]) ? baseline.df_sets[setName] : [];
      if (JSON.stringify(savedSet) !== JSON.stringify(setVal)) {
        nextSets[setName] = cloneValue(setVal);
      }
    }
    if (Object.keys(nextSets).length > 0) {
      next.df_sets = nextSets;
    }
  }
  if (staged.df_parameters && typeof staged.df_parameters === 'object') {
    const nextParams: DfParameters = {};
    for (const [tableKey, tableVal] of Object.entries(staged.df_parameters)) {
      if (!baseline) {
        nextParams[tableKey] = cloneValue(tableVal);
        continue;
      }
      const diff = computeAIDiff(baseline, { df_parameters: { [tableKey]: tableVal } });
      if (diff.changedTables[tableKey]) {
        nextParams[tableKey] = cloneValue(tableVal);
      }
    }
    if (Object.keys(nextParams).length > 0) {
      next.df_parameters = nextParams;
    }
  }
  return next.df_sets || next.df_parameters ? next : null;
}

/**
 * Overlays staged AI updates onto a scenario for live preview in DataInput,
 * DataTable, Plots, and InputSummary without mutating the saved baseline.
 * Only clones the staged tables/sets rather than deep-cloning the entire workbook.
 */
export function buildPreviewScenario(
  scenario: Scenario | null | undefined,
  staged: AIPromptUpdatedScenario | null | undefined,
): Scenario | null {
  if (!scenario) return null;
  if (!staged || (!staged.df_sets && !staged.df_parameters)) return scenario;
  const baseInput = scenario.data_input || ({} as ScenarioDataInput);
  const nextSets: DfSets = { ...(baseInput.df_sets || {}) };
  if (staged.df_sets) {
    for (const [key, val] of Object.entries(staged.df_sets)) {
      nextSets[key] = cloneValue(val);
    }
  }
  const nextParams: DfParameters = { ...(baseInput.df_parameters || {}) };
  if (staged.df_parameters) {
    for (const [key, val] of Object.entries(staged.df_parameters)) {
      nextParams[key] = cloneValue(val);
    }
  }
  return {
    ...scenario,
    data_input: {
      ...baseInput,
      df_sets: nextSets,
      df_parameters: nextParams,
    },
  };
}

/**
 * Computes exact cell-level and set-level differences between saved scenario
 * inputs and staged AI updates. Cell keys use `${rowIndex}:${colIndex}` to
 * align directly with DataTable rendering.
 */
export function computeAIDiff(
  savedInput: ScenarioDataInput | null | undefined,
  staged: AIPromptUpdatedScenario | null | undefined,
): ScenarioAIDiff {
  const empty: ScenarioAIDiff = {
    changedTables: {},
    changedSets: [],
    totalChangedTables: 0,
    totalChangedCells: 0,
    hasStagedChanges: false,
  };
  if (!savedInput || !staged) return empty;

  const savedParams: DfParameters = savedInput.df_parameters || {};
  const stagedParams: DfParameters = staged.df_parameters || {};
  const changedTables: Record<string, TableAIDiff> = {};
  let totalChangedCells = 0;

  for (const tableKey of Object.keys(stagedParams)) {
    const prevTable = savedParams[tableKey];
    const nextTable = stagedParams[tableKey];
    if (JSON.stringify(prevTable) === JSON.stringify(nextTable)) continue;

    if (
      !nextTable ||
      typeof nextTable !== 'object' ||
      Object.values(nextTable).some(v => v !== undefined && !Array.isArray(v)) ||
      (prevTable &&
        typeof prevTable === 'object' &&
        Object.values(prevTable).some(v => v !== undefined && !Array.isArray(v)))
    ) {
      changedTables[tableKey] = {
        tableKey,
        changedCells: {},
        changedCellCount: 1,
        changedRowCount: 1,
        deletedRowCount: 0,
        deletedRowKeys: [],
        droppedColumns: [],
        nonTabular: true,
      };
      totalChangedCells += 1;
      continue;
    }

    const nextTableTyped = nextTable as ParameterTable;
    const nextColumns = Object.keys(nextTableTyped);
    const prevObj = (prevTable as ParameterTable | undefined) || {};
    const droppedColumns = Object.keys(prevObj).filter(col => !nextColumns.includes(col));
    const changedCells: Record<string, AICellChange> = {};
    let changedRowCount = 0;
    const deletedRowKeys: string[] = [];
    let deletedRowCount = 0;

    const keyMatch = canMatchTableByKeys(prevObj, nextTableTyped);
    if (keyMatch) {
      const { prevRowByKey, nextRowKeys, nextRowCount } = keyMatch;
      const seenPrevRows = new Set<number>();
      for (let rowIdx = 0; rowIdx < nextRowCount; rowIdx += 1) {
        const prevRowIdx = prevRowByKey.get(nextRowKeys[rowIdx]);
        if (prevRowIdx !== undefined) seenPrevRows.add(prevRowIdx);
        let rowHasChange = false;
        nextColumns.forEach((col, colIdx) => {
          const before = prevRowIdx !== undefined ? prevObj[col]?.[prevRowIdx] : undefined;
          const after = nextTableTyped[col]?.[rowIdx];
          if (isBlankCell(before) && isBlankCell(after)) return;
          if (JSON.stringify(before) !== JSON.stringify(after)) {
            changedCells[`${rowIdx}:${colIdx}`] = { before, after };
            rowHasChange = true;
          }
        });
        if (rowHasChange) changedRowCount += 1;
      }
      prevRowByKey.forEach((prevIdx, key) => {
        if (!seenPrevRows.has(prevIdx)) {
          deletedRowKeys.push(key);
        }
      });
      deletedRowCount = deletedRowKeys.length;
    } else {
      const nextRowCount = Math.max(
        ...nextColumns.map(col => (nextTableTyped[col] || []).length),
        0,
      );
      const prevRowCount = Math.max(
        ...Object.keys(prevObj).map(col => (prevObj[col] || []).length),
        0,
      );
      for (let rowIdx = 0; rowIdx < nextRowCount; rowIdx += 1) {
        let rowHasChange = false;
        nextColumns.forEach((col, colIdx) => {
          const before = prevObj[col]?.[rowIdx];
          const after = nextTableTyped[col]?.[rowIdx];
          if (isBlankCell(before) && isBlankCell(after)) return;
          if (JSON.stringify(before) !== JSON.stringify(after)) {
            changedCells[`${rowIdx}:${colIdx}`] = { before, after };
            rowHasChange = true;
          }
        });
        if (rowHasChange) changedRowCount += 1;
      }
      if (prevRowCount > nextRowCount) {
        deletedRowCount = prevRowCount - nextRowCount;
      }
    }

    const changedCellCount = Object.keys(changedCells).length;
    if (changedCellCount > 0 || deletedRowCount > 0 || droppedColumns.length > 0) {
      changedTables[tableKey] = {
        tableKey,
        changedCells,
        changedCellCount,
        changedRowCount,
        deletedRowCount,
        deletedRowKeys,
        droppedColumns,
        nonTabular: false,
      };
      totalChangedCells += changedCellCount;
    }
  }

  const savedSets: DfSets = savedInput.df_sets || {};
  const stagedSets: DfSets | undefined = staged.df_sets;
  const changedSets: SetAIDiff[] = [];
  if (stagedSets) {
    for (const setName of Object.keys(stagedSets)) {
      const nextVal = stagedSets[setName];
      if (!Array.isArray(nextVal)) continue;
      const before = Array.isArray(savedSets[setName]) ? savedSets[setName] : [];
      if (JSON.stringify(before) !== JSON.stringify(nextVal)) {
        changedSets.push({ name: setName, before, after: nextVal });
      }
    }
  }

  const totalChangedTables = Object.keys(changedTables).length;
  return {
    changedTables,
    changedSets,
    totalChangedTables,
    totalChangedCells,
    hasStagedChanges: totalChangedTables > 0 || changedSets.length > 0,
  };
}

/**
 * Merges staged AI updates into the saved scenario to create the Scenario
 * payload sent to handleScenarioUpdate when the user clicks Apply.
 */
export function buildMergedSaveScenario(
  scenario: Scenario,
  staged: AIPromptUpdatedScenario,
): Scenario {
  const stagedCopy = cloneValue(staged);
  return {
    ...scenario,
    data_input: {
      ...scenario.data_input,
      df_sets: {
        ...(scenario.data_input?.df_sets || {}),
        ...(stagedCopy.df_sets || {}),
      },
      df_parameters: {
        ...(scenario.data_input?.df_parameters || {}),
        ...(stagedCopy.df_parameters || {}),
      },
    },
  };
}
