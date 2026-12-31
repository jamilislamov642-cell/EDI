import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Compass, X } from 'lucide-react';
import { useApp } from '@/store/AppStore';
import { Button } from '@/components/ui';

export type TourId = 'portfolio' | 'bp';

interface TourStep {
  title: string;
  body: string;
  route: string;
  /** Element id, or a CSS selector when wrapped in [ ] or starting with . or # */
  anchor?: string;
  hint?: string;
  onEnter?: () => void;
}

export interface TourDef {
  id: TourId;
  name: string;
  shortName: string;
  minutes: string;
  description: string;
  finishRoute?: string;
  steps: TourStep[];
}

interface TourContextValue {
  active: { tour: TourId; step: number } | null;
  start: (id: TourId) => void;
  stop: () => void;
  goTo: (id: TourId, step: number) => void;
  toasts: string[];
  tours: TourDef[];
}

const TourContext = createContext<TourContextValue | null>(null);

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function resolveAnchor(anchor: string): HTMLElement | null {
  if (anchor.startsWith('[') || anchor.startsWith('.') || anchor.startsWith('#')) {
    return document.querySelector<HTMLElement>(anchor);
  }
  return document.getElementById(anchor);
}

export function TourProvider({ children }: { children: ReactNode }) {
  const { openAssistant } = useApp();
  const navigate = useNavigate();
  const [active, setActive] = useState<{ tour: TourId; step: number } | null>(null);

  const tours = useMemo<TourDef[]>(() => {
    const portfolio: TourDef = {
      id: 'portfolio',
      name: 'Portfolio workflow demo',
      shortName: 'Portfolio workflow',
      minutes: '3 min',
      description: 'Follow one synthetic project from portfolio screening to a reviewed decision.',
      steps: [
        {
          title: 'Start with the demonstration portfolio',
          body:
            'The DEMO DATA strip on the Command Center summarises the 25 fictional projects: modeled NPV, committed capital, forecast annual output, operational emissions and decisions awaiting review. Every number here is synthetic and clearly labelled — it is never mixed with verified BP facts above.',
          route: '/',
          anchor: 'kpi-portfolio',
          hint: 'Each card shows the baseline comparison, direction and a sparkline across the cohort.',
        },
        {
          title: 'Screen the 25-project portfolio',
          body:
            'Search, filter by region, asset type or status, sort any column, hide columns, select rows and export the selection as CSV. Rows you select stay selected while you page through results.',
          route: '/portfolio',
          anchor: '[data-tour="portfolio-table"]',
          hint: 'Try filtering to a single region or typing “wind” into search.',
        },
        {
          title: 'Inspect a project',
          body:
            'Project P01 shows its summary, financial assumptions, expected output, emissions basis, milestones, risks, linked scenarios and decision history. From here you can edit assumptions, duplicate the project, create a scenario from it, or submit it for a decision.',
          route: '/portfolio/p01',
          anchor: 'project-summary',
          hint: 'Scenarios and decisions recalculate automatically when project assumptions change.',
        },
        {
          title: 'Open the linked scenario',
          body:
            'This template scenario exposes every input with its unit and validation — capacity, load factor, capex, opex, discount rate, carbon price and more. Change any value and the results panel recalculates live.',
          route: '/scenario-lab/s01',
          anchor: 'assumptions-form',
          hint: 'Preset templates are read-only; duplicate one to create an editable copy.',
        },
        {
          title: 'Stress-test the assumptions',
          body:
            'The sensitivity tornado ranks each input by its NPV swing across ±10% and ±20%. Below it, five stress tests and a deterministic Monte Carlo simulation show how robust the case is — not just the base case.',
          route: '/scenario-lab/s01?tab=sensitivity',
          anchor: 'sensitivity-panel',
          hint: 'Sensitivity is a local what-if analysis, not a forecast.',
        },
        {
          title: 'Compare scenarios side by side',
          body:
            'Up to four scenarios are ranked on NPV, lifetime emissions and capital efficiency. Pick a priority mode or drag the weights: the best-per-metric highlights, normalised scores and preferred scenario all update live.',
          route: '/scenario-lab/compare?ids=s01,s02,s03',
          anchor: 'compare-table',
          hint: 'The “balanced” mode simply averages the three normalised scores.',
        },
        {
          title: 'Review the recommendation and decide',
          body:
            'Decision D01 shows the engine-generated recommendation, the metrics supporting it and the conditions that could reverse the ranking. Submit for review, approve for further assessment, request changes or add a review note — every action is timestamped and logged. A decision record is an internal assessment step, never a real financial commitment.',
          route: '/decisions/d01',
          anchor: 'decision-actions',
          hint: 'That completes the 3-minute portfolio workflow demo.',
        },
      ],
      finishRoute: '/portfolio',
    };

    const bp: TourDef = {
      id: 'bp',
      name: 'BP intelligence demo',
      shortName: 'BP intelligence',
      minutes: '5 min',
      description: 'Verified public facts → strategy → hypothetical options → cited answer → executive brief → logged decision.',
      steps: [
        {
          title: 'Only verified public facts at the top',
          body:
            'Every headline card on the Command Center cites a public BP source, carries its reporting period and a provenance badge, and opens the evidence drawer. Nothing here is internal, forecast or live.',
          route: '/',
          anchor: 'public-facts',
          hint: 'Use the evidence icon on any card to see the source and the exact fact records.',
        },
        {
          title: 'Compare Q3 2026 with Q3 2025',
          body:
            'The comparison table contrasts two chosen reporting periods: underlying RC profit, operating cash flow, net debt, production, reliability and availability. Note the guardrails: net debt is a period-end balance and is never summed across quarters, and segment figures are rounded and never added up to a group total.',
          route: '/',
          anchor: 'public-facts',
          hint: 'Change the period selectors to compare any two periods loaded in the snapshot.',
        },
        {
          title: 'Strategy and targets with baselines',
          body:
            'Strategy Intelligence captures the 15 December 2026 strategy update: six pillars, plan prices, measure changes, and targets with dates, baselines and latest actuals. Where progress is not calculable from public data it says so — and the ROACE definition change (13.9% FY2025 on the old basis, 11% on the broader basis, >15% by 2030 target) is flagged explicitly.',
          route: '/strategy',
          anchor: 'strategy-targets',
          hint: 'Each target card links back to the source passage.',
        },
        {
          title: 'Public assets are a separate registry',
          body:
            'The map’s PUBLIC PORTFOLIO mode shows BP public assets only, distinct in styling from the DEMONSTRATION SCENARIOS markers. Approximate locations are drawn as hollow rings, undisclosed capital is shown as “Not publicly disclosed”, and asset data is verified against public disclosures as at 28 December 2026.',
          route: '/?map=public',
          anchor: 'map-card',
          hint: 'Click a marker for ownership, operator, disclosure status and the evidence link.',
        },
        {
          title: 'A hypothetical $1bn discretionary budget',
          body:
            'The BP Financial Decision Lab is a simulation, not BP guidance. Three illustrative options — A: Upstream reliability improvement, B: Refinery efficiency improvement, C: Flexible energy infrastructure — share a hypothetical $1 billion budget that is not BP capital allocation.',
          route: '/decision-lab',
          anchor: 'lab-options',
          hint: 'Every option is a demo model with editable inputs.',
        },
        {
          title: 'Change Brent and the capital cost',
          body:
            'Edit each option’s assumptions: Brent price, capital cost, capex, output and emissions. The lab also shows how BP’s published 2026 sensitivities work — $180m per $1/bbl on Brent — and why those published numbers apply only to 2026 and cannot be added to a 10-year model.',
          route: '/decision-lab',
          anchor: 'lab-inputs',
          hint: 'Add capital cost to the discount rate or slow construction and watch payback move.',
        },
        {
          title: 'See what would reverse the ranking',
          body:
            'The recommendation panel ranks the selected options using your priority weights and lists the conditions that could change the order. The budget meter shows utilisation and whether the selected portfolio fits inside the hypothetical $1 billion, and the published capex frame is shown only for context — never as available budget.',
          route: '/decision-lab',
          anchor: 'lab-recommendation',
          hint: 'Reset an option at any time to restore the seeded demonstration inputs.',
        },
        {
          title: 'Ask the Energy Analyst for a cited comparison',
          body:
            'This opens the Energy Analyst with the question “Compare Q3 2026 operating cash flow with Q3 2025”. The answer is computed from the loaded verified facts, labelled PUBLIC FACT with both periods, and lists the source with section and period. Ask it something not in the verified dataset and it will decline rather than invent a citation.',
          route: '/decision-lab',
          onEnter: () => openAssistant('Compare Q3 2026 operating cash flow with Q3 2025'),
          hint: 'Close the drawer (Escape) to continue the tour.',
        },
        {
          title: 'Generate the BP executive brief',
          body:
            'Reports assembles a print-friendly BP executive brief from the verified facts and the labeled hypothetical lab — title, date, demo notice, key metrics, charts, assumptions, recommendations, limitations and sources. Print it, download JSON, or export the underlying CSV.',
          route: '/reports?type=executive-brief',
          anchor: 'report-preview',
          hint: 'Use the report type selector for portfolio, project, scenario, emissions and decision reports.',
        },
        {
          title: 'Submit a decision and check the audit trail',
          body:
            'Decision D01 is a synthetic demonstration record. Submitting it for review, approving it for further assessment or requesting changes records who did it, when, and why — it never implies a real financial commitment. Finish the tour to see the entry in Activity.',
          route: '/decisions/d01',
          anchor: 'decision-actions',
          hint: 'That completes the 5-minute BP intelligence demo.',
        },
      ],
      finishRoute: '/activity',
    };

    return [portfolio, bp];
  }, [openAssistant]);

  const toursRef = useRef(tours);
  toursRef.current = tours;

  const start = useCallback(
    (id: TourId) => {
      const def = toursRef.current.find((t) => t.id === id);
      if (!def) return;
      setActive({ tour: id, step: 0 });
      navigate(def.steps[0].route);
      def.steps[0].onEnter?.();
    },
    [navigate],
  );

  const goTo = useCallback(
    (id: TourId, step: number) => {
      const def = toursRef.current.find((t) => t.id === id);
      if (!def) return;
      const idx = Math.max(0, Math.min(def.steps.length - 1, step));
      setActive({ tour: id, step: idx });
      navigate(def.steps[idx].route);
      def.steps[idx].onEnter?.();
    },
    [navigate],
  );

  const stop = useCallback(() => setActive(null), []);

  const value = useMemo(() => ({ active, start, stop, goTo, toasts: [], tours }), [active, start, stop, goTo, tours]);

  return (
    <TourContext.Provider value={value}>
      {children}
      <GuidedDemoCard />
    </TourContext.Provider>
  );
}

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error('useTour must be used inside TourProvider');
  return ctx;
}

function GuidedDemoCard() {
  const { active, stop, goTo, tours } = useTour();
  const navigate = useNavigate();
  const def = active ? tours.find((t) => t.id === active.tour) : undefined;
  const tourId = def?.id ?? null;
  const stepIndex = active?.step ?? 0;

  // Anchor highlight: polls briefly so lazy-loaded pages have time to mount.
  useEffect(() => {
    if (!tourId || !def) return;
    const step = def.steps[stepIndex];
    if (!step?.anchor) return;
    let cancelled = false;
    let highlighted: HTMLElement | null = null;
    let tries = 0;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      tries += 1;
      const el = resolveAnchor(step.anchor as string);
      if (el) {
        window.clearInterval(timer);
        highlighted = el;
        el.classList.add('tour-highlight');
        el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
      } else if (tries > 50) {
        window.clearInterval(timer);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      highlighted?.classList.remove('tour-highlight');
    };
  }, [tourId, stepIndex, def]);

  // Keyboard: Escape exits, arrows move between steps (ignored while typing).
  useEffect(() => {
    if (!tourId || !def) return;
    const onKey = (e: KeyboardEvent) => {
      // A drawer or modal layered above the tour owns Escape and arrows first.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        stop();
      } else if (e.key === 'ArrowRight' && stepIndex < def.steps.length - 1) {
        goTo(def.id, stepIndex + 1);
      } else if (e.key === 'ArrowLeft' && stepIndex > 0) {
        goTo(def.id, stepIndex - 1);
      }
    };
    // Capture phase runs before the drawer's document-level handler, so the
    // dialog is still mounted here and the tour is not exited alongside it.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [tourId, stepIndex, def, goTo, stop]);

  if (!active || !def) return null;
  const step = def.steps[active.step];
  const isFirst = active.step === 0;
  const isLast = active.step === def.steps.length - 1;
  const pct = Math.round(((active.step + 1) / def.steps.length) * 100);

  const next = () => {
    if (!isLast) {
      goTo(def.id, active.step + 1);
    } else {
      stop();
      if (def.finishRoute) navigate(def.finishRoute);
    }
  };

  return (
    <div
      role="region"
      aria-label="Guided demo"
      className="no-print fixed bottom-4 right-4 z-[70] w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-linestrong bg-panel3 shadow-2xl"
      style={{ boxShadow: 'var(--c-shadow-lg, 0 24px 60px rgba(0,0,0,0.45))' }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line bg-panel2 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--c-lime-soft)] text-lime">
            <Compass size={13} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[12px] font-semibold text-ink">{def.name}</p>
            <p className="text-[10.5px] text-faint">
              Step {active.step + 1} of {def.steps.length} · {def.minutes} · non-locking
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={stop}
          aria-label="Exit guided demo"
          className="shrink-0 rounded-md p-1 text-faint transition-colors hover:bg-panel hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>
      <div className="h-1 w-full bg-panel2" aria-hidden="true">
        <div className="h-full bg-lime transition-[width] duration-300" style={{ width: `${pct}%` }} />
      </div>
      <div className="space-y-2 px-3.5 py-3">
        <p className="text-[13.5px] font-semibold leading-snug text-ink">{step.title}</p>
        <p className="text-[12.5px] leading-relaxed text-muted">{step.body}</p>
        {step.hint ? (
          <p className="rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[11.5px] leading-snug text-muted">
            <span className="font-semibold text-lime">Tip:</span> {step.hint}
          </p>
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line bg-panel2 px-3.5 py-2.5">
        <button type="button" onClick={stop} className="text-[11.5px] font-medium text-muted hover:text-ink hover:underline">
          Exit
        </button>
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="secondary" icon={<ArrowLeft size={13} />} onClick={() => goTo(def.id, active.step - 1)} disabled={isFirst}>
            Back
          </Button>
          <Button size="sm" variant="primary" icon={isLast ? <Check size={13} /> : <ArrowRight size={13} />} onClick={next}>
            {isLast ? 'Finish' : 'Next'}
          </Button>
        </div>
      </div>
    </div>
  );
}
