import { describe, expect, it } from 'vitest';
import { appReducer } from '@/store/AppStore';
import { DEFAULT_COMPARE_IDS, SCHEMA_VERSION, STORAGE_KEY, clearState, createInitialState, loadState, saveState } from '@/store/persistence';
import { makeActivity } from '@/store/factories';
import { buildImportCommit, parseImportCsv } from '@/domain/import';
import type { AppState } from '@/store/types';
import type { Decision, Scenario } from '@/types/models';

const NOW = '2026-12-28T11:30:00.000Z';
const meta = { persona: 'analyst' as const, nowIso: NOW };

function memStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  };
}

const fresh = () => createInitialState();

describe('appReducer — workspace, persona and lab state', () => {
  it('creates a deterministic initial state with version, default persona, theme and compare ids', () => {
    const s = fresh();
    expect(s.version).toBe(SCHEMA_VERSION);
    expect(s.persona).toBe('executive');
    expect(s.theme).toBe('dark');
    expect(s.compareIds).toEqual(DEFAULT_COMPARE_IDS);
    expect(JSON.stringify(fresh())).toBe(JSON.stringify(s));
  });

  it('sets persona and theme without touching data', () => {
    const s = fresh();
    const p = appReducer(s, { type: 'persona/set', persona: 'analyst' });
    expect(p.persona).toBe('analyst');
    expect(p.projects).toBe(s.projects);
    const t = appReducer(s, { type: 'theme/set', theme: 'light' });
    expect(t.theme).toBe('light');
  });

  it('resets the workspace to the fresh seed while preserving the chosen theme', () => {
    const dirty: AppState = { ...fresh(), theme: 'light', persona: 'project-manager', projects: [], activities: [], importedFacts: [] };
    const reset = appReducer(dirty, { type: 'workspace/reset' });
    const seed = fresh();
    expect(reset.theme).toBe('light');
    expect(reset.persona).toBe('executive');
    expect(reset.projects).toHaveLength(seed.projects.length);
    expect(reset.activities).toHaveLength(seed.activities.length);
    expect(reset.importedFacts).toEqual([]);
    expect(reset.facts).toHaveLength(seed.facts.length);
  });

  it('updates the BP lab state', () => {
    const s = fresh();
    const next = { ...s.bpLab, budget: 900, selectedOptionIds: ['opt-c'] };
    const out = appReducer(s, { type: 'bplab/update', bpLab: next });
    expect(out.bpLab.budget).toBe(900);
    expect(out.bpLab.selectedOptionIds).toEqual(['opt-c']);
  });
});

describe('appReducer — projects, scenarios and activities', () => {
  it('updates a project, prepends the activity and refreshes linked decision recommendations', () => {
    const s = fresh();
    const p = { ...s.projects[0], capitalCost: s.projects[0].capitalCost * 1.5 };
    const activity = makeActivity(meta, s.activities, { type: 'project.updated', entityType: 'project', entityId: p.id, entityLabel: p.name, summary: 'Updated capital cost.' });
    const out = appReducer(s, { type: 'project/update', project: p, activity });
    expect(out.projects.find((x) => x.id === p.id)!.capitalCost).toBe(p.capitalCost);
    expect(out.activities[0]).toEqual(activity);
    expect(out.activities).toHaveLength(s.activities.length + 1);
    expect(out.activities[1]).toBe(s.activities[0]);
    const linked = out.decisions.filter((d) => d.scenarioIds.length > 0);
    expect(linked.length).toBeGreaterThan(0);
    for (const d of linked) expect(d.recommendation.generatedAt).toBe(NOW);
  });

  it('refreshes decision recommendations when a scenario changes', () => {
    const s = fresh();
    const sc: Scenario = { ...s.scenarios[0], assumptions: { ...s.scenarios[0].assumptions, energyPrice: s.scenarios[0].assumptions.energyPrice * 1.2 } };
    const activity = makeActivity(meta, s.activities, { type: 'scenario.saved', entityType: 'scenario', entityId: sc.id, entityLabel: sc.name, summary: 'Saved.' });
    const out = appReducer(s, { type: 'scenario/update', scenario: sc, activity });
    expect(out.scenarios.find((x) => x.id === sc.id)!.assumptions.energyPrice).toBe(sc.assumptions.energyPrice);
    expect(out.decisions.filter((d) => d.scenarioIds.length > 0).every((d) => d.recommendation.generatedAt === NOW)).toBe(true);
  });

  it('refuses to delete a demo preset but deletes user scenarios and unlinks them from decisions and compare', () => {
    const s = fresh();
    const preset = s.scenarios.find((x) => x.isDemoPreset)!;
    const act = makeActivity(meta, s.activities, { type: 'scenario.deleted', entityType: 'scenario', entityId: preset.id, entityLabel: preset.name, summary: 'x' });
    expect(appReducer(s, { type: 'scenario/delete', scenarioId: preset.id, activity: act })).toBe(s);

    const user: Scenario = { ...preset, id: 's-user-test', name: 'User scenario', isDemoPreset: false };
    const withUser: AppState = { ...s, scenarios: [...s.scenarios, user], compareIds: [...s.compareIds, 's-user-test'] };
    expect(withUser.compareIds).toContain('s-user-test');
    const del = makeActivity(meta, withUser.activities, { type: 'scenario.deleted', entityType: 'scenario', entityId: user.id, entityLabel: user.name, summary: 'Deleted.' });
    const out = appReducer(withUser, { type: 'scenario/delete', scenarioId: 's-user-test', activity: del });
    expect(out.scenarios.some((x) => x.id === 's-user-test')).toBe(false);
    expect(out.compareIds).not.toContain('s-user-test');
    for (const d of out.decisions) expect(d.scenarioIds).not.toContain('s-user-test');
  });

  it('deduplicates, validates and caps compare selections at four scenarios', () => {
    const s = fresh();
    const ids = s.scenarios.slice(0, 6).map((x) => x.id);
    const out = appReducer(s, { type: 'compare/set', ids: [...ids, ids[0], 'does-not-exist'] });
    expect(out.compareIds).toEqual(ids.slice(0, 4));
  });

  it('prepends newly created decisions and stores update activities newest-first', () => {
    const s = fresh();
    const newDecision: Decision = { ...s.decisions[0], id: 'd99', title: 'Test decision' };
    const createAct = makeActivity(meta, s.activities, { type: 'decision.created', entityType: 'decision', entityId: 'd99', entityLabel: 'Test decision', summary: 'Created.' });
    const created = appReducer(s, { type: 'decision/create', decision: newDecision, activity: createAct });
    expect(created.decisions[0].id).toBe('d99');
    expect(created.activities[0].id).toBe(createAct.id);

    const updated: Decision = { ...newDecision, status: 'In review' };
    const a1 = makeActivity(meta, created.activities, { type: 'decision.note', entityType: 'decision', entityId: 'd99', entityLabel: 'Test decision', summary: 'First event.' });
    const a2 = makeActivity(meta, [...created.activities, a1], { type: 'decision.submitted', entityType: 'decision', entityId: 'd99', entityLabel: 'Test decision', summary: 'Second event.' });
    const out = appReducer(created, { type: 'decision/update', decision: updated, activities: [a1, a2] });
    expect(out.decisions.find((d) => d.id === 'd99')!.status).toBe('In review');
    // Input order is oldest-first; newest must end up on top.
    expect(out.activities.slice(0, 2).map((a) => a.id)).toEqual([a2.id, a1.id]);
    expect(out.activities[2].id).toBe(createAct.id);
  });

  it('prepends report generation and arbitrary activity log entries', () => {
    const s = fresh();
    const reportAct = makeActivity(meta, s.activities, { type: 'report.generated', entityType: 'report', entityId: 'EDI-RPT-X', entityLabel: 'Executive brief', summary: 'Generated.' });
    const out = appReducer(s, { type: 'report/generated', activity: reportAct });
    expect(out.activities[0].id).toBe(reportAct.id);
    const logAct = makeActivity(meta, out.activities, { type: 'source.refreshed', entityType: 'source', entityId: 'BP_2026_Q3', entityLabel: 'Q3', summary: 'Logged.' });
    expect(appReducer(out, { type: 'activity/log', activity: logAct }).activities[0].id).toBe(logAct.id);
  });
});

describe('appReducer — sources and imports', () => {
  it('records a successful refresh on an unavailable source and prepends the activity', () => {
    const s = fresh();
    const src = s.sources.find((x) => x.id === 'EXT_EIA')!;
    expect(src.hasSnapshot).toBe(false);
    const act = makeActivity(meta, s.activities, { type: 'source.refreshed', entityType: 'source', entityId: 'EXT_EIA', entityLabel: src.name, summary: 'Attempted refresh — no live feed.' });
    const out = appReducer(s, { type: 'source/refresh', sourceId: 'EXT_EIA', timestamp: NOW, ok: true, extractedFacts: 0, activity: act });
    const after = out.sources.find((x) => x.id === 'EXT_EIA')!;
    expect(after.hasSnapshot).toBe(true);
    expect(after.status).toBe('snapshot');
    expect(after.lastSuccessfulRefresh).toBe(NOW);
    expect(out.activities[0].id).toBe(act.id);
  });

  it('leaves the source, its prior values and timestamp untouched when a refresh fails', () => {
    const s = fresh();
    const before = s.sources.find((x) => x.id === 'BP_2026_Q3')!;
    const act = makeActivity(meta, s.activities, { type: 'source.refreshed', entityType: 'source', entityId: 'BP_2026_Q3', entityLabel: before.name, summary: 'Refresh failed.' });
    const out = appReducer(s, { type: 'source/refresh', sourceId: 'BP_2026_Q3', timestamp: NOW, ok: false, extractedFacts: 0, activity: act });
    expect(out.sources.find((x) => x.id === 'BP_2026_Q3')).toBe(before);
    expect(out.facts).toBe(s.facts);
    expect(out.activities[0].id).toBe(act.id);
  });

  it('appends imported facts, records the batch, increments source counts and logs the activity', () => {
    const s = fresh();
    const csv = 'metricId,metricName,value,unit,periodLabel,factType,sourceId,notes\nimport_metric_demo,Imported metric demo,12.5,index,FY 2026,external,EXT_EIA,test row';
    const preview = parseImportCsv(csv, { defaultSourceId: 'EXT_EIA', sources: s.sources, existingFacts: s.facts });
    const commit = buildImportCommit(preview, { fileName: 'test.csv', persona: 'analyst', nowIso: NOW, existingBatches: s.importBatches })!;
    const act = makeActivity(meta, s.activities, { type: 'source.imported', entityType: 'source', entityId: 'EXT_EIA', entityLabel: 'EIA', summary: 'Imported 1 fact.' });
    const before = s.sources.find((x) => x.id === 'EXT_EIA')!;
    const out = appReducer(s, { type: 'facts/import', ...commit, activity: act });
    expect(out.facts).toHaveLength(s.facts.length + 1);
    expect(out.facts[out.facts.length - 1].id).toBe('imp-1-1');
    expect(out.importedFacts).toHaveLength(1);
    expect(out.importBatches[0]).toEqual(commit.batch);
    const after = out.sources.find((x) => x.id === 'EXT_EIA')!;
    expect(after.extractedFacts).toBe(before.extractedFacts + 1);
    expect(after.lastSuccessfulRefresh).toBe(NOW);
    expect(after.hasSnapshot).toBe(true);
    expect(out.activities[0].id).toBe(act.id);
    // Verified public facts are still present and unmodified.
    expect(out.facts.filter((f) => f.verification === 'verified')).toHaveLength(s.facts.filter((f) => f.verification === 'verified').length);
  });
});

describe('persistence', () => {
  it('saves and reloads the workspace through a storage adapter', () => {
    const storage = memStorage();
    const s: AppState = { ...fresh(), persona: 'analyst', theme: 'light' };
    saveState(s, storage);
    const raw = JSON.parse(storage.getItem(STORAGE_KEY)!);
    expect(raw.persona).toBe('analyst');
    expect(typeof raw.lastSavedAt).toBe('string');
    const loaded = loadState(storage);
    expect(loaded.persona).toBe('analyst');
    expect(loaded.theme).toBe('light');
    expect(loaded.projects).toHaveLength(s.projects.length);
    expect(loaded.facts).toHaveLength(s.facts.length);
  });

  it('falls back to a fresh seed when nothing is stored', () => {
    const loaded = loadState(memStorage());
    expect(loaded).toEqual(fresh());
    expect(loadState(null)).toEqual(fresh());
  });

  it('falls back to a fresh seed for corrupted JSON, a schema mismatch or missing core collections', () => {
    const corrupted = memStorage();
    corrupted.setItem(STORAGE_KEY, '{not valid json');
    expect(loadState(corrupted)).toEqual(fresh());

    const wrongVersion = memStorage();
    wrongVersion.setItem(STORAGE_KEY, JSON.stringify({ ...fresh(), version: 99, persona: 'analyst' }));
    expect(loadState(wrongVersion).persona).toBe('executive');

    const emptyProjects = memStorage();
    emptyProjects.setItem(STORAGE_KEY, JSON.stringify({ ...fresh(), projects: [] }));
    expect(loadState(emptyProjects).projects.length).toBe(fresh().projects.length);

    const notObject = memStorage();
    notObject.setItem(STORAGE_KEY, JSON.stringify([1, 2, 3]));
    expect(loadState(notObject)).toEqual(fresh());
  });

  it('merges defaults for optional collections missing from an older save', () => {
    const storage = memStorage();
    const base = fresh();
    const { importedFacts: _i, importBatches: _b, bpLab: _l, compareIds: _c, ...older } = base;
    void _i;
    void _b;
    void _l;
    void _c;
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...older, persona: 'analyst' }));
    const loaded = loadState(storage);
    expect(loaded.persona).toBe('analyst');
    expect(loaded.importedFacts).toEqual([]);
    expect(loaded.importBatches).toEqual([]);
    expect(loaded.compareIds).toEqual(DEFAULT_COMPARE_IDS);
    expect(loaded.bpLab.options).toHaveLength(3);
  });

  it('clears stored state and survives storage failures', () => {
    const storage = memStorage();
    saveState(fresh(), storage);
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();
    clearState(storage);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(() => saveState(fresh(), broken)).not.toThrow();
    expect(() => clearState(broken)).not.toThrow();
    expect(loadState(broken)).toEqual(fresh());
  });
});
