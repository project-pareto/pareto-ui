import {act, render, waitFor} from '@testing-library/react';
import {ScenarioProvider, useScenario, ScenarioContextValue} from '../context/ScenarioContext';
import {checkTasks, deleteScenario, fetchScenarios, updateExcel, updateScenario} from '../services/app.service';
import {copyScenario} from '../scenarioEdits';

jest.mock('../AppContext', () => ({useApp: () => ({port: 50011})}));
jest.mock('../services/app.service');

let context: ScenarioContextValue;
let initial: any;
let pending: Array<{sent: any; resolve: (response: any) => void}>;
const service = jest.requireActual('../services/app.service');
const originalFetch = global.fetch;

afterEach(() => { global.fetch = originalFetch; });

beforeEach(async () => {
  jest.resetAllMocks();
  initial = {id: 1, name: 'Saving test', results: {status: 'Draft', data: {}}, input_revision: 'r0',
    optimization: {runtime: 900, optimalityGap: 0},
    data_input: {df_sets: {ProductionPads: ['P1']}, df_parameters: {PadRates: {ProductionPads: ['P1'], T01: [100]}}}};
  pending = [];
  (checkTasks as jest.Mock).mockResolvedValue({tasks: []});
  // Exercise the production client/decoder as well as the provider. Only transport is faked.
  (fetchScenarios as jest.Mock).mockImplementation(service.fetchScenarios);
  (updateScenario as jest.Mock).mockImplementation(service.updateScenario);
  (updateExcel as jest.Mock).mockImplementation(service.updateExcel);
  (deleteScenario as jest.Mock).mockImplementation(service.deleteScenario);
  global.fetch = jest.fn((url, options) => {
    if (String(url).endsWith('/get_scenario_list/')) return Promise.resolve({ok: true, status: 200,
      json: async () => ({data: {1: copyScenario(initial)}})});
    if (String(url).endsWith('/update')) return new Promise(resolve => {
      pending.push({sent: JSON.parse(options.body).updatedScenario, resolve});
    });
    throw new Error(`Unexpected request: ${url}`);
  }) as jest.Mock;
  function Probe() { context = useScenario(); return null; }
  render(<ScenarioProvider navigate={jest.fn()}><Probe/></ScenarioProvider>);
  await waitFor(() => expect(context.scenarios[1]).toBeDefined());
  act(() => context.handleScenarioSelection(1));
});

function edit(field: string, value: number) {
  act(() => {
    const snapshot = copyScenario(context.scenarioData);
    snapshot.optimization[field] = value;
    void context.handleScenarioUpdate(snapshot);
  });
}

test('an invalid delete response retains the selected scenario and any unsaved draft', async () => {
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  (global.fetch as jest.Mock).mockResolvedValueOnce({ok: true, status: 200,
    json: async () => ({data: {1: copyScenario(initial)}})});
  await act(async () => {
    await expect(context.handleDeleteScenario(1)).rejects.toMatchObject({code: 'invalid_response'});
  });
  expect(context.scenarios[1]).toBeDefined();
  expect(context.scenarioData.id).toBe(1);
  expect(context.scenarioData.optimization.runtime).toBe(100);
  await acknowledge(0);
});

test('a checked delete publishes the returned scenario list', async () => {
  (global.fetch as jest.Mock).mockResolvedValueOnce({ok: true, status: 200, json: async () => ({data: {}})});
  await act(async () => {await context.handleDeleteScenario(1);});
  expect(context.scenarios).toEqual({});
  expect(deleteScenario).toHaveBeenCalledTimes(1);
});

async function acknowledge(index: number, additions = {}) {
  await act(async () => pending[index].resolve({ok: true, json: async () => ({data: {
    ...pending[index].sent, ...additions, input_revision: `r${index + 1}`,
  }})}));
}

test('three rapid settings edits survive older acknowledgements and retain server normalization', async () => {
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  edit('optimalityGap', 1);
  const normalized = {...initial.data_input, df_parameters: {...initial.data_input.df_parameters, NodeCapacities: {NetworkNodes: ['N1'], VALUE: [500]}}};
  await acknowledge(0, {data_input: normalized});
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(context.scenarioData.optimization.optimalityGap).toBe(1);
  expect(pending[1].sent.data_input).toEqual(normalized);
  expect(pending[1].sent.input_revision).toBe('r1');
  edit('runtime', 200);
  await acknowledge(1);
  await waitFor(() => expect(pending).toHaveLength(3));
  expect(pending[2].sent.optimization).toEqual({runtime: 200, optimalityGap: 1});
  expect(pending[2].sent.input_revision).toBe('r2');
  await acknowledge(2);
  expect(context.scenarioData.optimization).toEqual({runtime: 200, optimalityGap: 1});
  expect(context.scenarioData.data_input).toEqual(normalized);
  expect(context.isSaving).toBe(false);
});

test('queued settings retain a preceding table edit and its server-generated map data', async () => {
  let resolveTable: (response: any) => void;
  (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { resolveTable = resolve; }));
  const table = {ProductionPads: ['P1'], T01: [250]};
  act(() => { void context.handleUpdateExcel(1, 'PadRates', table); });
  await waitFor(() => expect(updateExcel).toHaveBeenCalledTimes(1));
  edit('runtime', 120);
  const updated = {...copyScenario(initial), input_revision: 'table-revision', data_input: {
    df_sets: initial.data_input.df_sets, df_parameters: {PadRates: table},
    map_data: {all_nodes: {P1: {node_type: 'ProductionPad'}}, arcs: {}, connections: {all_connections: {}}},
  }};
  await act(async () => resolveTable({ok: true, json: async () => updated}));
  await waitFor(() => expect(pending).toHaveLength(1));
  expect(pending[0].sent.input_revision).toBe('table-revision');
  expect(pending[0].sent.data_input).toEqual(updated.data_input);
  await acknowledge(0);
  expect(context.scenarioData.data_input.df_parameters.PadRates).toEqual(table);
});

test('failed saves stop later requests and retain the draft until an explicit reload', async () => {
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  edit('optimalityGap', 1);
  await act(async () => pending[0].resolve({ok: false, json: async () => ({detail: 'Inputs changed. Refresh first.'})}));
  await waitFor(() => expect(context.isSaving).toBe(false));
  expect(pending).toHaveLength(1);
  expect(context.saveError).toMatch(/previous save failed/i);
  expect(context.scenarioData.optimization).toEqual({runtime: 100, optimalityGap: 1});
  act(() => context.syncScenarioData());
  await waitFor(() => expect(context.saveError).toBeNull());
  expect(context.scenarioData.optimization).toEqual(initial.optimization);
  edit('runtime', 200);
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(pending[1].sent.input_revision).toBe('r0');
  await acknowledge(1);
});

test('a form mutating its prop cannot mutate the saved baseline', async () => {
  act(() => {
    context.scenarioData.optimization.runtime = 120;
    void context.handleScenarioUpdate({...context.scenarioData});
  });
  await waitFor(() => expect(pending).toHaveLength(1));
  expect(pending[0].sent.optimization.runtime).toBe(120);
  await acknowledge(0);
});

test('renaming during a settings save preserves the queued setting', async () => {
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  act(() => context.handleEditScenarioName('Renamed scenario', 1, true));
  await acknowledge(0);
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(context.scenarioData.name).toBe('Renamed scenario');
  expect(pending[1].sent.optimization.runtime).toBe(100);
  await acknowledge(1);
  expect(context.scenarioData.name).toBe('Renamed scenario');
});

test('saving one scenario cannot replace another selected scenario', async () => {
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  const second = {...copyScenario(initial), id: 2, name: 'Second scenario'};
  act(() => context.handleNewScenario(second));
  edit('runtime', 300);
  await acknowledge(0);
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(context.scenarioData.id).toBe(2);
  expect(context.scenarioData.optimization.runtime).toBe(300);
  expect(pending[1].sent.id).toBe(2);
  await acknowledge(1);
  act(() => context.handleScenarioSelection(1));
  expect(context.scenarioData.optimization.runtime).toBe(100);
});

test.each([
  ['missing data', {}],
  ['wrong scenario', {data: {id: 2}}],
  ['invalid table', {data: {data_input: {df_sets: {}, df_parameters: {PadRates: {T01: 100}}}}}],
  ['missing revision', {data: {input_revision: undefined}}],
])('a successful HTTP response with %s cannot acknowledge an edit', async (_label, payload) => {
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  const body = 'data' in payload ? {data: {...pending[0].sent, ...payload.data}} : payload;
  await act(async () => pending[0].resolve({ok: true, status: 200, json: async () => body}));
  expect(context.isSaving).toBe(false);
  expect(context.saveError).toMatch(/invalid response/i);
  expect(context.scenarioData.optimization.runtime).toBe(100);
  expect(context.scenarioData.input_revision).toBe('r0');
  edit('optimalityGap', 2);
  await waitFor(() => expect(context.isSaving).toBe(false));
  expect(pending).toHaveLength(1);
  expect(context.scenarioData.optimization.optimalityGap).toBe(2);
});

test('malformed reloads retain a failed draft until a valid reload succeeds', async () => {
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  await act(async () => pending[0].resolve({ok: false, status: 409, json: async () => ({detail: 'Reload first.'})}));
  (global.fetch as jest.Mock).mockResolvedValueOnce({ok: true, status: 200, json: async () => ({data: []})});
  act(() => context.syncScenarioData());
  await waitFor(() => expect(context.saveError).toMatch(/invalid response/i));
  expect(context.scenarioData.optimization.runtime).toBe(100);
  act(() => context.syncScenarioData());
  await waitFor(() => expect(context.saveError).toBeNull());
  expect(context.scenarioData.optimization.runtime).toBe(900);
});

test('a delayed reload cannot discard an edit made after the request', async () => {
  let resolveReload: (response: unknown) => void;
  (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {resolveReload = resolve;}));
  act(() => context.syncScenarioData());
  edit('runtime', 100);
  await waitFor(() => expect(pending).toHaveLength(1));
  await act(async () => resolveReload({ok: true, status: 200, json: async () => ({data: {1: copyScenario(initial)}})}));
  expect(context.scenarioData.optimization.runtime).toBe(100);
  await acknowledge(0);
  expect(context.scenarioData.optimization.runtime).toBe(100);
});

test('selecting a missing or deleted scenario bails out without crashing', () => {
  expect(() => {
    act(() => context.handleScenarioSelection(999));
  }).not.toThrow();
  expect(context.scenarioData).toBeNull();
});

test('acceptSavedScenario advances saveRequests so an in-flight syncScenarioData cannot clobber it', async () => {
  let resolveReload: (response: unknown) => void;
  (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { resolveReload = resolve; }));
  act(() => context.syncScenarioData());
  const externallySaved = {
    ...copyScenario(initial),
    input_revision: 'r-external',
    optimization: { ...initial.optimization, runtime: 450 },
  };
  act(() => context.acceptSavedScenario(externallySaved));
  await act(async () => resolveReload({ ok: true, status: 200, json: async () => ({ data: { 1: copyScenario(initial) } }) }));
  expect(context.scenarioData.input_revision).toBe('r-external');
  expect(context.scenarioData.optimization.runtime).toBe(450);
});

test('buildRestoredScenario preserves Optimized status when undoing an override edit', () => {
  const { buildRestoredScenario, extractUndoSnapshot } = require('../utils/scenarioHistory');
  const baseOptimized = {
    ...copyScenario(initial),
    input_revision: 'rev-override-2',
    override_values: { vb_y_overview_dict: { a: { variable: 'vb_y_Pipeline_dict', indexes: ['P1', 'N1', 'D1'], value: 1 } } },
    results: { status: 'Optimized', input_revision: 'rev-opt-0', data: {} },
  };
  const prevOptimized = {
    ...copyScenario(initial),
    input_revision: 'rev-override-1',
    override_values: { vb_y_overview_dict: {} },
    results: { status: 'Optimized', input_revision: 'rev-opt-0', data: {} },
  };
  const entry = {
    id: 'undo-1',
    label: 'Updated model overrides',
    source: 'user' as const,
    timestamp: '2026-12-17T00:00:00Z',
    snapshot: extractUndoSnapshot(prevOptimized),
  };
  const { restored, modelInputsChanged } = buildRestoredScenario(baseOptimized, entry);
  expect(modelInputsChanged).toBe(true);
  expect(restored.results.status).toBe('Optimized');
});

test('non-optimistic handleScenarioUpdate failure preserves baseline and allows retry', async () => {
  const snapshot = copyScenario(context.scenarioData);
  snapshot.data_input.df_parameters.PadRates.T01 = [250];
  let result: boolean | undefined;
  await act(async () => {
    const promise = context.handleScenarioUpdate(snapshot, false, 'json', { optimistic: false });
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(context.scenarioData.data_input.df_parameters.PadRates.T01).toEqual([100]);
    pending[0].resolve({ ok: false, status: 500, json: async () => ({ detail: 'Backend failed' }) });
    result = await promise;
  });
  expect(result).toBe(false);
  expect(context.scenarioData.data_input.df_parameters.PadRates.T01).toEqual([100]);
  expect(context.saveError).toMatch(/Backend failed/i);

  act(() => context.clearTransientSaveError?.(1));
  expect(context.saveError).toBeNull();

  let retryResult: boolean | undefined;
  await act(async () => {
    const retryPromise = context.handleScenarioUpdate(snapshot, false, 'json', { optimistic: false });
    await waitFor(() => expect(pending).toHaveLength(2));
    const saved = copyScenario(snapshot);
    saved.input_revision = 'r1';
    pending[1].resolve({ ok: true, status: 200, json: async () => ({ data: saved }) });
    retryResult = await retryPromise;
  });
  expect(retryResult).toBe(true);
  expect(context.saveError).toBeNull();
  expect(context.scenarioData.data_input.df_parameters.PadRates.T01).toEqual([250]);
});

test('acceptSavedScenario ignores deleted scenarios and runScenarioSave serializes behind queued edits', async () => {
  const order: string[] = [];
  let resolveDirect!: (value: any) => void;
  const directPromise = new Promise<any>(resolve => { resolveDirect = resolve; });

  let save1Promise!: Promise<boolean>;
  let directSavePromise!: Promise<any>;
  act(() => {
    const snap = copyScenario(context.scenarioData);
    snap.optimization.runtime = 500;
    save1Promise = context.handleScenarioUpdate(snap);
    directSavePromise = context.runScenarioSave!(1, async () => {
      order.push('direct-start');
      const res = await directPromise;
      order.push('direct-end');
      return res;
    });
  });

  await waitFor(() => expect(pending).toHaveLength(1));
  expect(order).toEqual([]);

  await act(async () => {
    const saved1 = copyScenario(pending[0].sent);
    saved1.input_revision = 'r1';
    pending[0].resolve({ ok: true, status: 200, json: async () => ({ data: saved1 }) });
    await save1Promise;
  });

  await waitFor(() => expect(order).toEqual(['direct-start']));
  await act(async () => {
    const saved2 = copyScenario(context.scenarioData);
    saved2.input_revision = 'r2';
    saved2.optimization.runtime = 300;
    resolveDirect(saved2);
    await directSavePromise;
  });
  expect(context.scenarioData.input_revision).toBe('r2');
  expect(context.scenarioData.optimization.runtime).toBe(300);

  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ data: {} }),
  });
  await act(async () => {
    await context.handleDeleteScenario(1);
  });
  expect(context.scenarios[1]).toBeUndefined();

  act(() => {
    context.acceptSavedScenario({ ...copyScenario(initial), id: 1, input_revision: 'r-ghost' });
  });
  expect(context.scenarios[1]).toBeUndefined();
});

test('goToModelResults respects hasUnsavedChanges via window.confirm', async () => {
  const { fetchScenario } = require('../services/app.service');
  const scenario2 = {
    ...copyScenario(initial),
    id: 2,
    name: 'Other scenario',
    results: { status: 'Optimized', data: {} },
  };
  (fetchScenario as jest.Mock).mockResolvedValue(scenario2);
  const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);

  act(() => {
    context.setScenarios(prev => ({ ...prev, 2: scenario2 }));
    context.addTask(2);
  });
  await waitFor(() => expect(context.lastCompletedScenario).toBe(2));

  act(() => context.setHasUnsavedChanges(true));
  act(() => context.goToModelResults());
  expect(confirmSpy).toHaveBeenCalledTimes(1);
  expect(context.scenarioData.id).toBe(1);

  act(() => context.goToModelResults());
  expect(confirmSpy).toHaveBeenCalledTimes(2);
  expect(context.scenarioData.id).toBe(2);
  confirmSpy.mockRestore();
});

test('buildRestoredScenario prefers cachedOptimized over polluted base.results and clears optimized_override_values', () => {
  const { buildRestoredScenario, extractUndoSnapshot } = require('../utils/scenarioHistory');
  const baseWithPollutedResults = {
    ...copyScenario(initial),
    input_revision: 'rev-override-2',
    override_values: { vb_y_overview_dict: { a: { value: 1 } } },
    optimized_override_values: { vb_y_overview_dict: { stale: true } },
    results: { status: 'Optimized', input_revision: 'rev-opt-0', data: { vb_y_overview_dict: [{ polluted: true }] } },
  };
  const prevOptimized = {
    ...copyScenario(initial),
    input_revision: 'rev-opt-0',
    override_values: { vb_y_overview_dict: {} },
    results: { status: 'Optimized', input_revision: 'rev-opt-0', data: {} },
  };
  const entry = {
    id: 'undo-2',
    label: 'Updated model overrides',
    source: 'user' as const,
    timestamp: '2026-12-21T00:00:00Z',
    snapshot: extractUndoSnapshot(prevOptimized),
  };
  const cachedOptimized = {
    input_revision: 'rev-opt-0',
    results: { status: 'Optimized', input_revision: 'rev-opt-0', data: { vb_y_overview_dict: [] } },
  };
  const { restored, modelInputsChanged } = buildRestoredScenario(baseWithPollutedResults, entry, cachedOptimized);
  expect(modelInputsChanged).toBe(true);
  expect(restored.results.data).toEqual({ vb_y_overview_dict: [] });
  expect('optimized_override_values' in restored).toBe(false);
});

test('clearTransientSaveError preserves failed optimistic saveError and runScenarioSave blocks stale syncScenarioData', async () => {
  // 1. In-flight syncScenarioData started before runScenarioSave must not clobber it.
  let resolveReload!: (response: unknown) => void;
  (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { resolveReload = resolve; }));
  act(() => context.syncScenarioData());

  let resolveDirect!: (value: any) => void;
  let directPromise!: Promise<any>;
  act(() => {
    directPromise = context.runScenarioSave!(1, () => new Promise(resolve => { resolveDirect = resolve; }));
  });
  await waitFor(() => expect(resolveDirect).toBeDefined());
  await act(async () => {
    resolveReload({ ok: true, status: 200, json: async () => ({ data: { 1: { ...copyScenario(initial), input_revision: 'r-stale' } } }) });
    resolveDirect({ ...copyScenario(initial), input_revision: 'r-fresh', optimization: { ...initial.optimization, runtime: 321 } });
    await directPromise;
  });
  expect(context.scenarioData.input_revision).toBe('r-fresh');
  expect(context.scenarioData.optimization.runtime).toBe(321);

  // 2. Failed optimistic save sets failedSaves; clearTransientSaveError must not wipe saveError.
  let optPromise!: Promise<boolean>;
  await act(async () => {
    const snap = copyScenario(context.scenarioData);
    snap.optimization.runtime = 111;
    optPromise = context.handleScenarioUpdate(snap);
    await waitFor(() => expect(pending).toHaveLength(1));
    pending[0].resolve({ ok: false, status: 500, json: async () => ({ detail: 'Optimistic failed' }) });
    await optPromise;
  });
  expect(context.saveError).toMatch(/Optimistic failed/i);
  act(() => context.clearTransientSaveError?.(1));
  expect(context.saveError).toMatch(/Optimistic failed/i);
});
