import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { HORIZON_OPTIONS } from '@/domain/regions';

const PREFS_KEY = 'edi.prefs.v1';

interface UiPrefsValue {
  horizon: number;
  setHorizon: (year: number) => void;
}

const UiPrefsContext = createContext<UiPrefsValue | null>(null);

export function UiPrefsProvider({ children }: { children: ReactNode }) {
  const [horizon, setHorizonState] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { horizon?: number };
        if (parsed.horizon && HORIZON_OPTIONS.includes(parsed.horizon)) return parsed.horizon;
      }
    } catch {
      // ignore
    }
    return 2035;
  });
  const setHorizon = useCallback((year: number) => {
    if (HORIZON_OPTIONS.includes(year)) setHorizonState(year);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ horizon }));
    } catch {
      // ignore
    }
  }, [horizon]);
  const value = useMemo(() => ({ horizon, setHorizon }), [horizon, setHorizon]);
  return <UiPrefsContext.Provider value={value}>{children}</UiPrefsContext.Provider>;
}

export function useUiPrefs(): UiPrefsValue {
  const ctx = useContext(UiPrefsContext);
  if (!ctx) throw new Error('useUiPrefs must be used inside UiPrefsProvider');
  return ctx;
}
