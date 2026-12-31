import { buildSeedWorkspace, SEED_VERSION } from '@/domain/seed';
import { SOURCES, VERIFIED_FACTS } from '@/domain/bpFacts';
import { defaultBpLabState } from '@/domain/bpLab';
import type { AppState } from '@/store/types';

export const STORAGE_KEY = 'edi.workspace.v1';
export const SCHEMA_VERSION = 1;
export const DEFAULT_COMPARE_IDS = ['s01', 's02', 's03'];
export const SEEDED_AT = '2026-12-28T08:00:00.000Z';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createInitialState(): AppState {
  const seed = buildSeedWorkspace();
  return {
    version: SCHEMA_VERSION,
    persona: 'executive',
    theme: 'dark',
    workspaceName: 'Demo workspace',
    seededAt: SEEDED_AT,
    lastSavedAt: null,
    projects: seed.projects,
    scenarios: seed.scenarios,
    decisions: seed.decisions,
    activities: seed.activities,
    facts: clone(VERIFIED_FACTS),
    importedFacts: [],
    importBatches: [],
    sources: clone(SOURCES).map((s) => ({ ...s, extractedFacts: VERIFIED_FACTS.filter((f) => f.sourceId === s.id).length })),
    bpLab: defaultBpLabState(),
    compareIds: [...DEFAULT_COMPARE_IDS],
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Loads the persisted workspace. Any parse error, schema mismatch or missing
 * core collection falls back to a fresh deterministic seed. Optional collections
 * added after the first seed are merged from defaults rather than discarded.
 */
export function loadState(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): AppState {
  const fresh = createInitialState();
  if (!storage) return fresh;
  let raw: string | null = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return fresh;
  }
  if (!raw) return fresh;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return fresh;
    if (parsed.version !== SCHEMA_VERSION) return fresh;
    const coreArrays = ['projects', 'scenarios', 'decisions', 'activities'] as const;
    for (const key of coreArrays) {
      if (!Array.isArray(parsed[key]) || (parsed[key] as unknown[]).length === 0) return fresh;
    }
    const merged: AppState = {
      ...fresh,
      ...(parsed as Partial<AppState>),
      version: SCHEMA_VERSION,
      facts: Array.isArray(parsed.facts) && parsed.facts.length > 0 ? (parsed.facts as AppState['facts']) : fresh.facts,
      importedFacts: Array.isArray(parsed.importedFacts) ? (parsed.importedFacts as AppState['importedFacts']) : fresh.importedFacts,
      importBatches: Array.isArray(parsed.importBatches) ? (parsed.importBatches as AppState['importBatches']) : fresh.importBatches,
      sources: Array.isArray(parsed.sources) && parsed.sources.length > 0 ? (parsed.sources as AppState['sources']) : fresh.sources,
      bpLab: isRecord(parsed.bpLab) && Array.isArray((parsed.bpLab as { options?: unknown }).options) ? (parsed.bpLab as unknown as AppState['bpLab']) : fresh.bpLab,
      compareIds: Array.isArray(parsed.compareIds) ? (parsed.compareIds as string[]) : fresh.compareIds,
      persona: parsed.persona === 'analyst' || parsed.persona === 'project-manager' || parsed.persona === 'executive' ? parsed.persona : fresh.persona,
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      workspaceName: typeof parsed.workspaceName === 'string' ? parsed.workspaceName : fresh.workspaceName,
      seededAt: typeof parsed.seededAt === 'string' ? parsed.seededAt : fresh.seededAt,
      lastSavedAt: typeof parsed.lastSavedAt === 'string' ? parsed.lastSavedAt : null,
    };
    return merged;
  } catch {
    return fresh;
  }
}

export function saveState(state: AppState, storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...state, seedVersion: SEED_VERSION, lastSavedAt: new Date().toISOString() }));
  } catch {
    // Storage may be unavailable (private mode / quota). The in-memory workspace keeps working.
  }
}

export function clearState(storage: Pick<Storage, 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
