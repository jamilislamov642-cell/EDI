import type {
  ActivityEntry,
  BpLabState,
  Decision,
  FactRecord,
  ImportedFactBatch,
  PersonaId,
  Project,
  Scenario,
  SourceRecord,
} from '@/types/models';

export type Theme = 'dark' | 'light';

export interface AppState {
  version: number;
  persona: PersonaId;
  theme: Theme;
  workspaceName: string;
  seededAt: string;
  lastSavedAt: string | null;
  projects: Project[];
  scenarios: Scenario[];
  decisions: Decision[];
  activities: ActivityEntry[];
  /** Verified public BP facts plus manually imported facts. */
  facts: FactRecord[];
  /** Facts created through manual import only (subset of facts). */
  importedFacts: FactRecord[];
  importBatches: ImportedFactBatch[];
  sources: SourceRecord[];
  bpLab: BpLabState;
  compareIds: string[];
}

export interface SourceUpdate {
  sourceId: string;
  extractedFactsDelta: number;
  timestamp: string;
}

export type AppAction =
  | { type: 'persona/set'; persona: PersonaId }
  | { type: 'theme/set'; theme: Theme }
  | { type: 'workspace/reset' }
  | { type: 'project/add'; project: Project; activity: ActivityEntry }
  | { type: 'project/update'; project: Project; activity: ActivityEntry }
  | { type: 'project/duplicate'; project: Project; activity: ActivityEntry }
  | { type: 'scenario/create'; scenario: Scenario; activity: ActivityEntry }
  | { type: 'scenario/update'; scenario: Scenario; activity: ActivityEntry }
  | { type: 'scenario/delete'; scenarioId: string; activity: ActivityEntry }
  | { type: 'compare/set'; ids: string[]; activity?: ActivityEntry }
  | { type: 'decision/create'; decision: Decision; activity: ActivityEntry }
  | { type: 'decision/update'; decision: Decision; activities: ActivityEntry[] }
  | { type: 'activity/log'; activity: ActivityEntry }
  | { type: 'report/generated'; activity: ActivityEntry }
  | { type: 'source/refresh'; sourceId: string; timestamp: string; ok: boolean; extractedFacts?: number; activity: ActivityEntry }
  | { type: 'facts/import'; facts: FactRecord[]; batch: ImportedFactBatch; activity: ActivityEntry; sourceUpdates: SourceUpdate[] }
  | { type: 'bplab/update'; bpLab: BpLabState };
