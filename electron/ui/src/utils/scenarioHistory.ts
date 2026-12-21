import type {
  Scenario,
  ScenarioOverrides,
  ScenarioPropagation,
  ScenarioUndoEntry,
  ScenarioUndoSnapshot,
} from '../types';
import { copyScenario as copyInputs } from '../scenarioEdits';
import { CategoryNames } from '../util';

export const MAX_UNDO_STEPS = 20;

export interface OptimizedResultsCacheEntry {
  input_revision: string;
  results: Scenario['results'];
  optimized_override_values?: Scenario['optimized_override_values'];
}

export const makeUndoId = (): string =>
  `undo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const normalizeOverrideValues = (
  overrides?: ScenarioOverrides,
): ScenarioOverrides | undefined => {
  if (!overrides || typeof overrides !== 'object') return undefined;
  const nonEmpty = Object.entries(overrides).filter(
    ([, table]) => table != null && typeof table === 'object' && Object.keys(table).length > 0,
  );
  return nonEmpty.length > 0 ? (Object.fromEntries(nonEmpty) as ScenarioOverrides) : undefined;
};

export const modelInputsEqual = (
  a: Pick<ScenarioUndoSnapshot, 'data_input' | 'optimization' | 'override_values'>,
  b: Pick<ScenarioUndoSnapshot, 'data_input' | 'optimization' | 'override_values'>,
): boolean =>
  JSON.stringify(a.data_input) === JSON.stringify(b.data_input) &&
  JSON.stringify(a.optimization) === JSON.stringify(b.optimization) &&
  JSON.stringify(normalizeOverrideValues(a.override_values)) ===
    JSON.stringify(normalizeOverrideValues(b.override_values));

export const undoSnapshotsEqual = (a: ScenarioUndoSnapshot, b: ScenarioUndoSnapshot): boolean =>
  a.name === b.name && modelInputsEqual(a, b);

export const extractUndoSnapshot = (scenario: Scenario): ScenarioUndoSnapshot => ({
  name: scenario.name,
  data_input: copyInputs(scenario.data_input),
  optimization: copyInputs(scenario.optimization),
  ...(scenario.override_values !== undefined
    ? { override_values: copyInputs(scenario.override_values) }
    : {}),
  status: scenario.results?.status ?? null,
  ...(scenario.input_revision ? { input_revision: scenario.input_revision } : {}),
  ...(scenario.results?.input_revision
    ? { results_input_revision: scenario.results.input_revision }
    : {}),
});

export const inferUndoLabel = (
  before: Scenario,
  after: Scenario,
  propagateChanges?: ScenarioPropagation,
): string => {
  if (propagateChanges === 'map') return 'Saved network map edit';
  const beforePeriods = before.data_input?.df_sets?.TimePeriods;
  const afterPeriods = after.data_input?.df_sets?.TimePeriods;
  if (JSON.stringify(beforePeriods) !== JSON.stringify(afterPeriods)) {
    return 'Updated planning periods';
  }
  const beforeParams = before.data_input?.df_parameters || {};
  const afterParams = after.data_input?.df_parameters || {};
  const allTables = Array.from(new Set([...Object.keys(beforeParams), ...Object.keys(afterParams)]));
  const changedTables = allTables.filter(
    key => JSON.stringify(beforeParams[key]) !== JSON.stringify(afterParams[key]),
  );
  const setsChanged =
    JSON.stringify(before.data_input?.df_sets || {}) !== JSON.stringify(after.data_input?.df_sets || {});
  if (changedTables.length === 1 && !setsChanged) {
    const key = changedTables[0];
    return `Saved ${CategoryNames[key] || key}`;
  }
  if (changedTables.length > 1) {
    return `Saved ${changedTables.length} input tables`;
  }
  if (setsChanged) return 'Updated scenario sets';
  if (before.name !== after.name) return 'Renamed scenario';
  if (JSON.stringify(before.optimization) !== JSON.stringify(after.optimization)) {
    return 'Updated optimization settings';
  }
  if (JSON.stringify(before.override_values) !== JSON.stringify(after.override_values)) {
    return 'Updated model overrides';
  }
  return 'Saved scenario changes';
};

export const buildRestoredScenario = (
  base: Scenario,
  entry: ScenarioUndoEntry,
  cachedOptimized?: OptimizedResultsCacheEntry,
): { restored: Scenario; modelInputsChanged: boolean } => {
  const restored: Scenario = {
    ...copyInputs(base),
    name: entry.snapshot.name,
    data_input: copyInputs(entry.snapshot.data_input),
    optimization: copyInputs(entry.snapshot.optimization),
    ...(entry.snapshot.override_values !== undefined
      ? { override_values: copyInputs(entry.snapshot.override_values) }
      : {}),
  };
  if (entry.snapshot.override_values === undefined) {
    delete restored.override_values;
  }
  const modelInputsChanged = !modelInputsEqual(base, restored);
  if (modelInputsChanged) {
    const targetResultsRev = entry.snapshot.results_input_revision || entry.snapshot.input_revision;
    if (
      entry.snapshot.status === 'Optimized' &&
      targetResultsRev &&
      cachedOptimized?.input_revision === targetResultsRev
    ) {
      restored.results = copyInputs(cachedOptimized.results);
      if (cachedOptimized.optimized_override_values !== undefined) {
        restored.optimized_override_values = copyInputs(cachedOptimized.optimized_override_values);
      } else {
        delete restored.optimized_override_values;
      }
    } else if (
      entry.snapshot.status === 'Optimized' &&
      targetResultsRev &&
      base.results?.input_revision === targetResultsRev
    ) {
      restored.results = { ...restored.results, status: 'Optimized' };
    } else if (
      entry.snapshot.status === 'Draft' ||
      entry.snapshot.status === 'Incomplete' ||
      ['Infeasible', 'failure'].includes(String(base.results?.status || ''))
    ) {
      restored.results = {
        status: entry.snapshot.status === 'Incomplete' ? 'Incomplete' : 'Draft',
        data: {},
      };
      delete restored.optimized_override_values;
    } else if (restored.results?.status === 'Optimized') {
      restored.results = { ...restored.results, status: 'Not Optimized' };
    }
    if (restored.aiDiagnosis) {
      restored.aiDiagnosis = { ...restored.aiDiagnosis, outdated: true };
    }
  }
  return { restored, modelInputsChanged };
};
