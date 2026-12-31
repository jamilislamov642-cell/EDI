import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react';
import type { AppAction, AppState, Theme } from '@/store/types';
import { createInitialState, loadState, saveState } from '@/store/persistence';
import { refreshDecisions, type Meta } from '@/store/factories';
import type { AssistantEvidence, PersonaId } from '@/types/models';

// ---------------------------------------------------------------------------
// Reducer (pure, exported for tests)
// ---------------------------------------------------------------------------

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'persona/set':
      return { ...state, persona: action.persona };
    case 'theme/set':
      return { ...state, theme: action.theme };
    case 'workspace/reset': {
      const fresh = createInitialState();
      return { ...fresh, theme: state.theme };
    }
    case 'project/add':
      return {
        ...state,
        projects: [...state.projects, action.project],
        activities: [action.activity, ...state.activities],
      };
    case 'project/update': {
      const projects = state.projects.map((p) => (p.id === action.project.id ? action.project : p));
      return {
        ...state,
        projects,
        decisions: refreshDecisions(state.decisions, state.scenarios, projects, action.activity.timestamp),
        activities: [action.activity, ...state.activities],
      };
    }
    case 'project/duplicate':
      return {
        ...state,
        projects: [...state.projects, action.project],
        activities: [action.activity, ...state.activities],
      };
    case 'scenario/create': {
      const scenarios = [...state.scenarios, action.scenario];
      return {
        ...state,
        scenarios,
        decisions: refreshDecisions(state.decisions, scenarios, state.projects, action.activity.timestamp),
        activities: [action.activity, ...state.activities],
      };
    }
    case 'scenario/update': {
      const scenarios = state.scenarios.map((s) => (s.id === action.scenario.id ? action.scenario : s));
      return {
        ...state,
        scenarios,
        decisions: refreshDecisions(state.decisions, scenarios, state.projects, action.activity.timestamp),
        activities: [action.activity, ...state.activities],
      };
    }
    case 'scenario/delete': {
      if (state.scenarios.some((s) => s.id === action.scenarioId && s.isDemoPreset)) return state;
      const scenarios = state.scenarios.filter((s) => s.id !== action.scenarioId);
      const decisions = refreshDecisions(
        state.decisions.map((d) =>
          d.scenarioIds.includes(action.scenarioId)
            ? { ...d, scenarioIds: d.scenarioIds.filter((id) => id !== action.scenarioId), updatedAt: action.activity.timestamp }
            : d,
        ),
        scenarios,
        state.projects,
        action.activity.timestamp,
      );
      return {
        ...state,
        scenarios,
        decisions,
        compareIds: state.compareIds.filter((id) => id !== action.scenarioId),
        activities: [action.activity, ...state.activities],
      };
    }
    case 'compare/set': {
      const valid = [...new Set(action.ids)].filter((id) => state.scenarios.some((s) => s.id === id)).slice(0, 4);
      return {
        ...state,
        compareIds: valid,
        activities: action.activity ? [action.activity, ...state.activities] : state.activities,
      };
    }
    case 'decision/create':
      return {
        ...state,
        decisions: [action.decision, ...state.decisions],
        activities: [action.activity, ...state.activities],
      };
    case 'decision/update': {
      const decisions = state.decisions.map((d) => (d.id === action.decision.id ? action.decision : d));
      // action.activities arrives in the order events occurred (oldest first); newest ends up on top.
      const newestFirst = [...action.activities].reverse();
      return {
        ...state,
        decisions,
        activities: [...newestFirst, ...state.activities],
      };
    }
    case 'activity/log':
      return { ...state, activities: [action.activity, ...state.activities] };
    case 'report/generated':
      return { ...state, activities: [action.activity, ...state.activities] };
    case 'source/refresh': {
      const sources = state.sources.map((s) => {
        if (s.id !== action.sourceId) return s;
        // A failed refresh leaves the last verified snapshot and its timestamp untouched.
        if (!action.ok) return s;
        return {
          ...s,
          status: 'snapshot' as const,
          lastSuccessfulRefresh: action.timestamp,
          hasSnapshot: true,
          extractedFacts: action.extractedFacts !== undefined ? action.extractedFacts : s.extractedFacts,
        };
      });
      return { ...state, sources, activities: [action.activity, ...state.activities] };
    }
    case 'facts/import': {
      const sourceMap = new Map(action.sourceUpdates.map((u) => [u.sourceId, u]));
      const sources = state.sources.map((s) => {
        const u = sourceMap.get(s.id);
        if (!u) return s;
        return {
          ...s,
          extractedFacts: s.extractedFacts + u.extractedFactsDelta,
          lastSuccessfulRefresh: u.timestamp,
          hasSnapshot: true,
          status: 'snapshot' as const,
        };
      });
      return {
        ...state,
        facts: [...state.facts, ...action.facts],
        importedFacts: [...state.importedFacts, ...action.facts],
        importBatches: [action.batch, ...state.importBatches],
        sources,
        activities: [action.activity, ...state.activities],
      };
    }
    case 'bplab/update':
      return { ...state, bpLab: action.bpLab };
    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface EvidenceTarget {
  sourceId: string;
  title?: string;
  section?: string;
  period?: string;
  quote?: string;
}

export interface AppContextValue {
  state: AppState;
  dispatch: Dispatch<AppAction>;
  getMeta: () => Meta;
  setPersona: (persona: PersonaId) => void;
  setTheme: (theme: Theme) => void;
  resetWorkspace: () => void;
  toasts: ToastItem[];
  toast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  assistantOpen: boolean;
  assistantRequest: { question: string; nonce: number } | null;
  openAssistant: (question?: string) => void;
  closeAssistant: () => void;
  evidence: EvidenceTarget | null;
  openEvidence: (target: string | EvidenceTarget | AssistantEvidence) => void;
  closeEvidence: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children, initial }: { children: ReactNode; initial?: AppState }) {
  const [state, dispatch] = useReducer(appReducer, initial, (seed) => seed ?? loadState());
  const stateRef = useRef(state);
  stateRef.current = state;

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounter = useRef(0);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const toast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      toastCounter.current += 1;
      const id = `toast-${toastCounter.current}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      window.setTimeout(() => dismissToast(id), 5200);
    },
    [dismissToast],
  );

  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantRequest, setAssistantRequest] = useState<{ question: string; nonce: number } | null>(null);
  const nonceRef = useRef(0);
  const openAssistant = useCallback((question?: string) => {
    setAssistantOpen(true);
    if (question) {
      nonceRef.current += 1;
      setAssistantRequest({ question, nonce: nonceRef.current });
    }
  }, []);
  const closeAssistant = useCallback(() => setAssistantOpen(false), []);

  const [evidence, setEvidence] = useState<EvidenceTarget | null>(null);
  const openEvidence = useCallback((target: string | EvidenceTarget | AssistantEvidence) => {
    setEvidence(typeof target === 'string' ? { sourceId: target } : { ...target });
  }, []);
  const closeEvidence = useCallback(() => setEvidence(null), []);

  const getMeta = useCallback((): Meta => ({ persona: stateRef.current.persona, nowIso: new Date().toISOString() }), []);
  const setPersona = useCallback((persona: PersonaId) => dispatch({ type: 'persona/set', persona }), []);
  const setTheme = useCallback((theme: Theme) => dispatch({ type: 'theme/set', theme }), []);
  const resetWorkspace = useCallback(() => dispatch({ type: 'workspace/reset' }), []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.theme);
  }, [state.theme]);

  useEffect(() => {
    const timer = window.setTimeout(() => saveState(state), 120);
    return () => window.clearTimeout(timer);
  }, [state]);

  const value = useMemo<AppContextValue>(
    () => ({
      state,
      dispatch,
      getMeta,
      setPersona,
      setTheme,
      resetWorkspace,
      toasts,
      toast,
      dismissToast,
      assistantOpen,
      assistantRequest,
      openAssistant,
      closeAssistant,
      evidence,
      openEvidence,
      closeEvidence,
    }),
    [state, getMeta, setPersona, setTheme, resetWorkspace, toasts, toast, dismissToast, assistantOpen, assistantRequest, openAssistant, closeAssistant, evidence, openEvidence, closeEvidence],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
