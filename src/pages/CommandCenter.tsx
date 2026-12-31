import { Suspense, lazy, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Compass,
  Database,
  FileText,
  Gauge,
  Lightbulb,
  Minus,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import clsx from 'clsx';
import {
  Area,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '@/store/AppStore';
import { useUiPrefs } from '@/store/UiPrefs';
import { Badge, Button, Callout, EmptyState, InfoTip, ProvenanceBadge, Sparkline, StatusBadge, type Tone } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { AXIS_PROPS, ChartTooltip, GRID_PROPS, SERIES_COLORS } from '@/components/charts';
import { useTour } from '@/components/GuidedDemo';
import { computeChange, computePointChange, factNumber, findFact, provenanceOfFact, sourceById, SNAPSHOT_DATE } from '@/domain/bpFacts';
import { factValueText } from '@/domain/factFormat';
import { fmtAxisNumber, fmtEmissions, fmtMWh, fmtNum, fmtPct, fmtSignedNum, fmtSignedPct, fmtUsdM, fmtUsdBnFromM, fmtRelativeTime } from '@/domain/format';
import { detectInsights } from '@/domain/insights';
import {
  allocationByAssetType,
  cohortCumulative,
  isCommitted,
  priorityDecisions,
  recommendedActions,
  summarizePortfolio,
} from '@/domain/portfolio';
import { REGION_PROFILES, demandForecast, FORECAST_START_YEAR } from '@/domain/regions';
import { buildDecisions, buildProjects, buildScenarios } from '@/domain/seed';
import type { AssetType, DetectedInsight, FactRecord } from '@/types/models';

const WorldMap = lazy(() => import('@/components/WorldMap'));

// ---------------------------------------------------------------------------
// Verified public headline KPIs
// ---------------------------------------------------------------------------

type Direction = 'up-good' | 'down-good' | 'neutral';

interface HeadlineCfg {
  id: string;
  label: string;
  metricId: string;
  period: string;
  definition: string;
  direction: Direction;
  compare: Array<{ label: string; period: string; kind: 'pct' | 'points' }>;
  format: (v: number) => string;
  unit?: string;
  sourceFallbackId: string;
}

const HEADLINES: HeadlineCfg[] = [
  {
    id: 'kpi-urc',
    label: 'Underlying RC profit',
    metricId: 'underlying_rc_profit',
    period: 'Q3 2026',
    definition:
      'Underlying replacement cost profit attributable to BP shareholders — a non-IFRS measure as defined by BP. Comparison percentages are calculated by EDI from reported figures.',
    direction: 'up-good',
    compare: [
      { label: 'Q3 2025', period: 'Q3 2025', kind: 'pct' },
      { label: 'Q2 2026', period: 'Q2 2026', kind: 'pct' },
    ],
    format: (v) => fmtUsdBnFromM(v, 3),
    sourceFallbackId: 'BP_2026_Q3',
  },
  {
    id: 'kpi-ocf',
    label: 'Operating cash flow',
    metricId: 'operating_cash_flow',
    period: 'Q3 2026',
    definition: 'Net cash provided by operating activities for the quarter (IFRS). Comparison percentages are calculated by EDI from reported figures.',
    direction: 'up-good',
    compare: [
      { label: 'Q3 2025', period: 'Q3 2025', kind: 'pct' },
      { label: 'Q2 2026', period: 'Q2 2026', kind: 'pct' },
    ],
    format: (v) => fmtUsdBnFromM(v, 3),
    sourceFallbackId: 'BP_2026_Q3',
  },
  {
    id: 'kpi-netdebt',
    label: 'Net debt',
    metricId: 'net_debt',
    period: 'Q3 2026',
    definition:
      'Net debt is a non-IFRS point-in-time balance at the end of the reporting period (30 September 2026). It is never summed across quarters. A decrease is shown as favourable.',
    direction: 'down-good',
    compare: [
      { label: 'Q2 2026', period: 'Q2 2026', kind: 'pct' },
      { label: 'Q3 2025', period: 'Q3 2025', kind: 'pct' },
    ],
    format: (v) => fmtUsdBnFromM(v, 3),
    sourceFallbackId: 'BP_2026_Q3',
  },
  {
    id: 'kpi-prod',
    label: 'Upstream production',
    metricId: 'upstream_production',
    period: 'Q3 2026',
    definition: 'Reported upstream production for the quarter, in thousand barrels of oil equivalent per day. Shown as mboe/d (million boe per day).',
    direction: 'neutral',
    compare: [],
    format: (v) => `${fmtNum(v / 1000, 3)}`,
    unit: 'mboe/d',
    sourceFallbackId: 'BP_2026_Q3',
  },
  {
    id: 'kpi-reliability',
    label: 'Upstream reliability',
    metricId: 'upstream_plant_reliability',
    period: 'Q3 2026',
    definition:
      'BP-operated upstream plant reliability: 100% less unplanned plant deferrals divided by installed production capacity. Excludes non-operated assets. Changes shown in percentage points.',
    direction: 'up-good',
    compare: [
      { label: 'Q2 2026', period: 'Q2 2026', kind: 'points' },
      { label: 'FY 2025', period: 'FY 2025', kind: 'points' },
    ],
    format: (v) => `${v.toFixed(1)}%`,
    sourceFallbackId: 'BP_2026_Q3',
  },
  {
    id: 'kpi-refining',
    label: 'Refining availability',
    metricId: 'refining_availability',
    period: 'Q3 2026',
    definition: 'BP-operated refining availability (Solomon Associates operational availability). Changes shown in percentage points.',
    direction: 'up-good',
    compare: [
      { label: 'Q2 2026', period: 'Q2 2026', kind: 'points' },
      { label: 'FY 2025', period: 'FY 2025', kind: 'points' },
    ],
    format: (v) => `${v.toFixed(1)}%`,
    sourceFallbackId: 'BP_2026_Q3',
  },
  {
    id: 'kpi-ghg',
    label: 'Operational GHG emissions',
    metricId: 'operational_ghg_emissions',
    period: 'FY 2025',
    definition:
      'Operational-control Scope 1 and 2 GHG emissions (MtCO2e), operational boundary only. This is an absolute figure and is never added to an emissions intensity.',
    direction: 'down-good',
    compare: [{ label: 'FY 2024', period: 'FY 2024', kind: 'pct' }],
    format: (v) => `${v.toFixed(1)}`,
    unit: 'MtCO2e',
    sourceFallbackId: 'BP_2025_AR',
  },
];

const COMPARE_METRICS: Array<{ metricId: string; label: string; kind: 'usd' | 'mboe' | 'pct' | 'mt'; note?: string }> = [
  { metricId: 'underlying_rc_profit', label: 'Underlying RC profit', kind: 'usd', note: 'Non-IFRS. Percentages calculated by EDI.' },
  { metricId: 'operating_cash_flow', label: 'Operating cash flow', kind: 'usd' },
  { metricId: 'net_debt', label: 'Net debt', kind: 'usd', note: 'Point-in-time balance — never summed across periods.' },
  { metricId: 'upstream_production', label: 'Upstream production', kind: 'mboe' },
  { metricId: 'upstream_plant_reliability', label: 'Upstream plant reliability', kind: 'pct' },
  { metricId: 'refining_availability', label: 'Refining availability', kind: 'pct' },
  { metricId: 'operational_ghg_emissions', label: 'Operational GHG emissions (Scope 1 & 2)', kind: 'mt', note: 'Operational boundary only.' },
  { metricId: 'capital_expenditure', label: 'Capital expenditure', kind: 'usd' },
];

function formatCompareValue(value: number, kind: 'usd' | 'mboe' | 'pct' | 'mt'): string {
  if (kind === 'usd') return fmtUsdBnFromM(value, Math.abs(value) >= 1000 ? 3 : 2).replace(/\.?0+bn$/, 'bn');
  if (kind === 'mboe') return `${fmtNum(value / 1000, 3)} mboe/d`;
  if (kind === 'pct') return `${value.toFixed(1)}%`;
  return `${value.toFixed(1)} MtCO2e`;
}

function formatCompareDelta(cur: number, prev: number, kind: 'usd' | 'mboe' | 'pct' | 'mt'): { text: string; tone: 'teal' | 'rose' | 'muted' } {
  if (kind === 'pct') {
    const { points } = computePointChange(cur, prev);
    return { text: `${fmtSignedNum(points, 1, ' pts')}`, tone: points > 0 ? 'teal' : points < 0 ? 'rose' : 'muted' };
  }
  if (kind === 'usd') {
    const ch = computeChange(cur, prev);
    return {
      text: `${ch.absolute >= 0 ? '+' : '−'}${fmtUsdBnFromM(Math.abs(ch.absolute), 3).replace(/\.?0+bn$/, 'bn')} (${fmtSignedPct(ch.pct)})`,
      tone: ch.absolute >= 0 ? 'teal' : 'rose',
    };
  }
  const ch = computeChange(cur, prev);
  return {
    text: `${ch.absolute >= 0 ? '+' : '−'}${fmtNum(Math.abs(kind === 'mboe' ? ch.absolute / 1000 : ch.absolute), 3)} (${fmtSignedPct(ch.pct)})`,
    tone: ch.absolute >= 0 ? 'teal' : 'rose',
  };
}

const INSIGHT_TONE: Record<DetectedInsight['category'], Tone> = {
  'Financial change': 'sky',
  'Operational improvement': 'teal',
  'Operational deterioration': 'amber',
  Guidance: 'sky',
  'Portfolio change': 'lime',
  'Emissions change': 'teal',
  'Data freshness': 'muted',
  Model: 'amber',
};

const ASSET_COLORS = ['var(--c-lime)', 'var(--c-sky)', 'var(--c-teal)', 'var(--c-amber)', 'var(--c-rose)', 'var(--c-violet)', '#8fd3ff', '#d0d8e4'];

let seedReviewCache: number | null = null;
function seededInReview(): number {
  if (seedReviewCache === null) {
    const ps = buildProjects();
    seedReviewCache = buildDecisions(ps, buildScenarios(ps), []).filter((d) => d.status === 'In review').length;
  }
  return seedReviewCache;
}

function cumulativeEmissionsCohort(projects: ReturnType<typeof buildProjects>): number[] {
  const committed = projects.filter(isCommitted);
  const byYear = new Map<number, number>();
  for (const p of committed) byYear.set(p.startYear, (byYear.get(p.startYear) ?? 0) + p.annualOutputMWh * p.emissionsFactor);
  let running = 0;
  return [...byYear.keys()].sort((a, b) => a - b).map((y) => (running += byYear.get(y)!));
}

export default function CommandCenter() {
  const { state, openEvidence, openAssistant } = useApp();
  const { horizon } = useUiPrefs();
  const { start: startTour, tours } = useTour();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [showAllInsights, setShowAllInsights] = useState(false);
  const [curPeriod, setCurPeriod] = useState('Q3 2026');
  const [prevPeriod, setPrevPeriod] = useState('Q3 2025');

  const mapMode = searchParams.get('map') === 'demo' ? 'demo' : 'public';
  const assetId = searchParams.get('asset');
  const mapKey = `${mapMode}-${assetId ?? ''}`;

  const headlineFacts = useMemo(() => {
    return HEADLINES.map((cfg) => {
      const fact = findFact(state.facts, cfg.metricId, cfg.period);
      const compares = cfg.compare
        .map((c) => ({ ...c, fact: findFact(state.facts, cfg.metricId, c.period) }))
        .filter((c): c is typeof c & { fact: FactRecord } => Boolean(c.fact) && factNumber(c.fact) !== null);
      const source = fact ? state.sources.find((s) => s.id === fact.sourceId) ?? sourceById(fact.sourceId) : undefined;
      return { cfg, fact, compares, source };
    });
  }, [state.facts, state.sources]);

  const insights = useMemo(
    () => detectInsights(state.facts, state.projects, state.scenarios, state.decisions, state.sources),
    [state.facts, state.projects, state.scenarios, state.decisions, state.sources],
  );
  const visibleInsights = showAllInsights ? insights : insights.slice(0, 4);

  const summary = useMemo(() => summarizePortfolio(state.projects, state.decisions), [state.projects, state.decisions]);
  const npvSpark = useMemo(() => cohortCumulative(state.projects, 'npv').map((p) => p.value), [state.projects]);
  const capexSpark = useMemo(() => cohortCumulative(state.projects, 'capitalCost').map((p) => p.value), [state.projects]);
  const outputSpark = useMemo(() => cohortCumulative(state.projects, 'annualOutputMWh').map((p) => p.value), [state.projects]);
  const emissionsSpark = useMemo(() => cumulativeEmissionsCohort(state.projects), [state.projects]);

  const allocation = useMemo(() => allocationByAssetType(state.projects).filter((r) => r.projectCount > 0 && r.capital > 0), [state.projects]);
  const allocationTotal = allocation.reduce((s, r) => s + r.capital, 0);
  const prio = useMemo(() => priorityDecisions(state.decisions, state.scenarios, state.projects).slice(0, 3), [state.decisions, state.scenarios, state.projects]);
  const actions = useMemo(
    () => recommendedActions(state.persona, state.projects, state.scenarios, state.decisions, state.activities),
    [state.persona, state.projects, state.scenarios, state.decisions, state.activities],
  );

  const demandData = useMemo(() => {
    const byYear = new Map<number, { year: number; historical: number | null; base: number | null; high: number | null; low: number | null }>();
    for (const r of REGION_PROFILES) {
      const pts = demandForecast(r, horizon);
      for (const p of pts) {
        const row = byYear.get(p.year) ?? { year: p.year, historical: null, base: null, high: null, low: null };
        if (p.historical !== null) row.historical = (row.historical ?? 0) + p.historical;
        if (p.base !== null) row.base = (row.base ?? 0) + p.base;
        if (p.high !== null) row.high = (row.high ?? 0) + p.high;
        if (p.low !== null) row.low = (row.low ?? 0) + p.low;
        byYear.set(p.year, row);
      }
    }
    return [...byYear.values()].sort((a, b) => a.year - b.year);
  }, [horizon]);

  const lastHistYear = 2025;
  const demandEnd = demandData[demandData.length - 1];
  const demandGrowth = demandEnd?.base && byYearBase(demandData, lastHistYear) ? demandEnd.base / byYearBase(demandData, lastHistYear)! - 1 : null;

  const periodOptions = useMemo(() => {
    const set = new Set<string>();
    for (const m of COMPARE_METRICS) for (const f of state.facts.filter((x) => x.metricId === m.metricId)) set.add(f.periodLabel);
    set.add('Q3 2026');
    set.add('Q3 2025');
    return [...set];
  }, [state.facts]);

  const compareRows = useMemo(() => {
    return COMPARE_METRICS.map((m) => {
      const cur = findFact(state.facts, m.metricId, curPeriod);
      const prev = findFact(state.facts, m.metricId, prevPeriod);
      const curV = factNumber(cur);
      const prevV = factNumber(prev);
      return {
        ...m,
        cur,
        prev,
        curV,
        prevV,
        curText: curV !== null ? formatCompareValue(curV, m.kind) : cur ? factValueText(cur) : 'Not in snapshot',
        prevText: prevV !== null ? formatCompareValue(prevV, m.kind) : prev ? factValueText(prev) : 'Not in snapshot',
        delta: curV !== null && prevV !== null ? formatCompareDelta(curV, prevV, m.kind) : null,
      };
    });
  }, [state.facts, curPeriod, prevPeriod]);

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------------------ */}
      {/* Verified public facts                                              */}
      {/* ------------------------------------------------------------------ */}
      <section id="public-facts" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker flex items-center gap-2">
              BP · verified public snapshot <ProvenanceBadge kind="verified-fact" />
            </p>
            <h2 className="section-title mt-1">Q3 2026 and FY 2025 reported headlines</h2>
            <p className="mt-0.5 max-w-3xl text-[12px] leading-snug text-muted">
              Every figure below is a reported public BP disclosure for the period shown. Nothing on this strip is live, forecast or internal. Hover the info icon for
              definitions and click the source chip to open the evidence.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="teal" icon={<ShieldCheck size={12} />}>
              Snapshot {SNAPSHOT_DATE}
            </Badge>
            <Link to="/sources" className="btn btn-secondary btn-sm">
              <Database size={13} /> {state.sources.length} data sources
            </Link>
            <Link to="/strategy" className="btn btn-secondary btn-sm">
              Strategy & targets <ArrowRight size={13} />
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {headlineFacts.map(({ cfg, fact, compares, source }) => {
            const value = factNumber(fact);
            const sourceName = source?.name ?? cfg.sourceFallbackId;
            return (
              <div key={cfg.id} className="card flex flex-col gap-2 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{cfg.label}</p>
                  <InfoTip content={cfg.definition} side="bottom" wide />
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="tnum text-[25px] font-semibold leading-none tracking-tight text-ink">{value !== null ? cfg.format(value) : 'Not disclosed'}</span>
                  {cfg.unit ? <span className="text-[12px] font-medium text-muted">{cfg.unit}</span> : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="muted">{cfg.period}</Badge>
                  {cfg.metricId === 'net_debt' ? <Badge tone="amber">as at 30 Sep 2026</Badge> : null}
                </div>
                <div className="min-h-[34px] space-y-0.5">
                  {compares.length === 0 ? (
                    <p className="text-[11.5px] text-faint">No comparable prior period in the loaded snapshot.</p>
                  ) : (
                    compares.map((c) => {
                      const cv = factNumber(c.fact) as number;
                      const cur = value as number;
                      let text = '';
                      let t: 'teal' | 'amber' | 'muted' = 'muted';
                      if (c.kind === 'points') {
                        const { points } = computePointChange(cur, cv);
                        text = `${fmtSignedNum(points, 1, ' pts')} vs ${c.label}`;
                        if (points !== 0 && cfg.direction !== 'neutral') {
                          const good = cfg.direction === 'up-good' ? points > 0 : points < 0;
                          t = good ? 'teal' : 'amber';
                        }
                      } else {
                        const ch = computeChange(cur, cv);
                        text = `${ch.absolute >= 0 ? '+' : '−'}${fmtUsdBnFromM(Math.abs(ch.absolute), 3)} (${fmtSignedPct(ch.pct)}) vs ${c.label}`;
                        if (ch.absolute !== 0 && cfg.direction !== 'neutral') {
                          const good = cfg.direction === 'down-good' ? ch.absolute < 0 : ch.absolute > 0;
                          t = good ? 'teal' : 'amber';
                        }
                      }
                      return (
                        <p key={c.period} className={clsx('tnum text-[11.5px] leading-snug', t === 'teal' ? 'text-teal' : t === 'amber' ? 'text-amber' : 'text-muted')}>
                          {text}
                        </p>
                      );
                    })
                  )}
                </div>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-1.5 border-t border-line pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      fact
                        ? openEvidence({ sourceId: fact.sourceId, title: sourceName, section: fact.metricName, period: fact.periodLabel, quote: fact.quote ?? `${fact.metricName} ${fact.periodLabel}: ${factValueText(fact)}` })
                        : openEvidence({ sourceId: cfg.sourceFallbackId })
                    }
                    className="inline-flex max-w-full items-center gap-1 text-[11px] font-medium text-teal hover:underline"
                    title={`Open evidence: ${sourceName}`}
                  >
                    <ShieldCheck size={12} className="shrink-0" />
                    <span className="truncate">{sourceName}</span>
                    <ArrowUpRight size={11} className="shrink-0" />
                  </button>
                  <ProvenanceBadge kind={fact ? provenanceOfFact(fact) : 'unknown'} />
                </div>
              </div>
            );
          })}

          {/* 8th tile: freshness */}
          <div className="card flex flex-col gap-2 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Data freshness</p>
              <InfoTip
                side="bottom"
                wide
                content="EDI uses a bundled snapshot of public BP disclosures retrieved on 28 December 2026. No live market or company feed is connected; figures carry the reporting period of their publication and are never labelled live."
              />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="tnum text-[25px] font-semibold leading-none tracking-tight text-ink">{state.sources.length}</span>
              <span className="text-[12px] font-medium text-muted">sources loaded</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="teal">Snapshot</Badge>
              <Badge tone="amber">0 live feeds</Badge>
            </div>
            <div className="min-h-[34px] space-y-0.5 text-[11.5px] leading-snug text-muted">
              <p>Retrieved 28 Dec 2026 · facts carry their publication period.</p>
              <p className="text-faint">Market spot prices are unavailable offline and are never fabricated.</p>
            </div>
            <div className="mt-auto flex items-center justify-between gap-1.5 border-t border-line pt-2">
              <Link to="/sources" className="inline-flex items-center gap-1 text-[11px] font-medium text-lime hover:underline">
                <RefreshCw size={11} /> Review sources & refresh
              </Link>
              <ProvenanceBadge kind="external-market" />
            </div>
          </div>
        </div>

        {/* Period comparison table */}
        <SectionCard
          title="Compare reporting periods"
          subtitle="Pick any two reported periods loaded in the snapshot. EDI calculates the change; guardrails prevent invalid arithmetic."
          action={<Badge tone="muted">VERIFIED PUBLIC FACTS</Badge>}
        >
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="label !mb-0">Current period</span>
              <select className="input h-9 !w-auto !py-0 !text-[12.5px]" value={curPeriod} onChange={(e) => setCurPeriod(e.target.value)} aria-label="Current period">
                {periodOptions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <span className="pb-2 text-[12px] text-faint">compared with</span>
            <label className="flex flex-col gap-1">
              <span className="label !mb-0">Prior period</span>
              <select className="input h-9 !w-auto !py-0 !text-[12.5px]" value={prevPeriod} onChange={(e) => setPrevPeriod(e.target.value)} aria-label="Prior period">
                {periodOptions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <p className="pb-2 text-[11.5px] text-faint">Periods are compared as published — never restated across quarters or segments.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col" className="text-right">{curPeriod}</th>
                  <th scope="col" className="text-right">{prevPeriod}</th>
                  <th scope="col" className="text-right">EDI-calculated change</th>
                  <th scope="col">Source</th>
                </tr>
              </thead>
              <tbody>
                {compareRows.map((r) => {
                  const src = r.cur ? sourceById(r.cur.sourceId) : r.prev ? sourceById(r.prev.sourceId) : undefined;
                  return (
                    <tr key={r.metricId}>
                      <td>
                        <span className="font-medium text-ink">{r.label}</span>
                        {r.note ? <span className="mt-0.5 block text-[11px] text-faint">{r.note}</span> : null}
                      </td>
                      <td className="tnum text-right font-medium text-ink">{r.curText}</td>
                      <td className="tnum text-right text-muted">{r.prevText}</td>
                      <td className={clsx('tnum text-right font-medium', r.delta ? (r.delta.tone === 'teal' ? 'text-teal' : r.delta.tone === 'rose' ? 'text-amber' : 'text-muted') : 'text-faint')}>
                        {r.delta ? r.delta.text : '—'}
                      </td>
                      <td>
                        {r.cur ? (
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-teal hover:underline"
                            onClick={() =>
                              openEvidence({
                                sourceId: (r.cur as FactRecord).sourceId,
                                title: src?.name,
                                section: (r.cur as FactRecord).metricName,
                                period: curPeriod,
                                quote: (r.cur as FactRecord).quote ?? `${(r.cur as FactRecord).metricName} ${curPeriod}: ${r.curText}`,
                              })
                            }
                          >
                            <FileText size={12} /> {src?.name ?? 'Source'}
                          </button>
                        ) : (
                          <span className="text-[11.5px] text-faint">Not in snapshot</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2.5 text-[11px] leading-snug text-faint">
            Guardrails: net debt is a period-end balance and is never summed across quarters. Segment figures are rounded and never summed to a group total, which is why the
            segment table is shown only on Strategy Intelligence. Values not published for a period display as “Not in snapshot”.
          </p>
        </SectionCard>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Auto-detected insights                                             */}
      {/* ------------------------------------------------------------------ */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker flex items-center gap-1.5">
              <Lightbulb size={12} /> Auto-detected insights
            </p>
            <h2 className="section-title mt-1">What changed, by rule</h2>
            <p className="mt-0.5 max-w-3xl text-[12px] leading-snug text-muted">
              Each insight is produced by an explicit rule over the loaded records. The trigger, supporting values and attribution statement are shown so the reasoning can
              be audited.
            </p>
          </div>
          {insights.length > 4 ? (
            <button type="button" onClick={() => setShowAllInsights((v) => !v)} className="text-[12px] font-medium text-lime hover:underline">
              {showAllInsights ? 'Show fewer insights' : `Show all ${insights.length} insights`}
            </button>
          ) : null}
        </div>
        {insights.length === 0 ? (
          <EmptyState icon={<Lightbulb size={18} />} title="No rules triggered" body="No detectable changes were found in the loaded records." />
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {visibleInsights.map((ins) => (
              <div key={ins.id} className="card flex flex-col gap-2 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <Badge tone={INSIGHT_TONE[ins.category]}>{ins.category}</Badge>
                  <span className="text-[11px] text-faint">Confidence: {ins.confidence}</span>
                </div>
                <p className="text-[13.5px] font-semibold leading-snug text-ink">{ins.title}</p>
                <ul className="space-y-0.5">
                  {ins.supportingValues.map((v, i) => (
                    <li key={i} className="tnum text-[12px] leading-snug text-muted">
                      • {v}
                    </li>
                  ))}
                </ul>
                <p className="text-[12px] leading-snug text-muted">{ins.interpretation}</p>
                <p className="text-[11.5px] leading-snug text-faint">Attribution: {ins.attribution}</p>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
                  <button
                    type="button"
                    onClick={() => openEvidence({ sourceId: ins.sourceId, title: ins.sourceTitle, section: ins.rule, period: ins.period })}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-teal hover:underline"
                  >
                    <ShieldCheck size={12} /> {ins.sourceTitle}
                  </button>
                  <div className="flex items-center gap-1.5">
                    {ins.route ? (
                      <Button size="sm" variant="secondary" icon={<ArrowRight size={12} />} onClick={() => navigate(ins.route as string)}>
                        Open
                      </Button>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={() => openAssistant(`Explain this insight: ${ins.title}`)}>
                      Ask analyst
                    </Button>
                  </div>
                </div>
                <p className="text-[10.5px] leading-snug text-faint">
                  {ins.rule} · {ins.confidenceExplanation}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Synthetic portfolio KPI row                                        */}
      {/* ------------------------------------------------------------------ */}
      <section id="kpi-portfolio" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker flex items-center gap-2">
              Demonstration portfolio · synthetic <Badge tone="lime">DEMO DATA</Badge> <Badge tone="amber">MODEL ESTIMATE</Badge>
            </p>
            <h2 className="section-title mt-1">Illustrative portfolio KPIs</h2>
            <p className="mt-0.5 max-w-3xl text-[12px] leading-snug text-muted">
              Computed live from the 25 fictional demonstration projects, none of which are BP assets. Comparisons and sparklines use the seeded cohort baseline.
            </p>
          </div>
          <Link to="/portfolio" className="btn btn-secondary btn-sm">
            Open portfolio <ArrowRight size={13} />
          </Link>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <PortfolioKpi
            label="Modeled NPV"
            value={fmtUsdM(summary.totalNpv, { digits: 1 })}
            tooltip="Sum of modeled base-case NPV across committed (non-Proposal) demonstration projects, discounted at each project's discount rate. Model estimate on synthetic data."
            current={summary.totalNpv}
            baseline={summary.baseline.totalNpv}
            higherIsBetter
            spark={npvSpark}
            tone="lime"
          />
          <PortfolioKpi
            label="Capital committed"
            value={fmtUsdM(summary.capitalCommitted)}
            tooltip="Total capital cost of committed demonstration projects, excluding Proposals in the pipeline."
            current={summary.capitalCommitted}
            baseline={summary.baseline.capitalCommitted}
            higherIsBetter={false}
            spark={capexSpark}
            tone="sky"
          />
          <PortfolioKpi
            label="Forecast annual output"
            value={fmtMWh(summary.annualOutputMWh)}
            tooltip="Annual output of committed projects at start of operations (MWh equivalent; gas and oil converted to MWh for comparability)."
            current={summary.annualOutputMWh}
            baseline={summary.baseline.annualOutputMWh}
            higherIsBetter
            spark={outputSpark}
            tone="teal"
          />
          <PortfolioKpi
            label="Annual operational emissions"
            value={fmtEmissions(summary.annualEmissions)}
            tooltip="Annual operational emissions at start of operations = annual output × emissions factor. Operational boundary only; these are synthetic factors."
            current={summary.annualEmissions}
            baseline={summary.baseline.annualEmissions}
            higherIsBetter={false}
            spark={emissionsSpark}
            tone="amber"
          />
          <PortfolioKpi
            label="Decisions awaiting review"
            value={`${summary.decisionsInReview.length}`}
            tooltip="Decisions in the demo workspace currently in 'In review' status. Changes as you submit, approve, archive or reset decisions."
            current={summary.decisionsInReview.length}
            baseline={seededInReview()}
            higherIsBetter={false}
            spark={[
              state.decisions.filter((d) => d.status === 'Draft').length,
              state.decisions.filter((d) => d.status === 'In review').length,
              state.decisions.filter((d) => d.status === 'Changes requested').length,
              state.decisions.filter((d) => d.status === 'Approved for further assessment').length,
            ]}
            tone="rose"
            suffix={`${summary.activeDecisions.length} active decisions`}
          />
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* World map                                                          */}
      {/* ------------------------------------------------------------------ */}
      <section id="map-card" className="card overflow-hidden p-0">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 pb-3 pt-4">
          <div>
            <p className="kicker">Geographic portfolio view</p>
            <h2 className="section-title mt-1">Asset & portfolio map</h2>
            <p className="mt-0.5 max-w-2xl text-[12px] leading-snug text-muted">
              Two separate registries share one map. <span className="font-medium text-ink">PUBLIC PORTFOLIO</span> plots BP public assets from the verified snapshot with a solid
              ring (approximate locations drawn hollow). <span className="font-medium text-ink">DEMONSTRATION SCENARIOS</span> plots the synthetic projects sized and coloured by
              the chosen metric. Styling, tooltips and detail panels differ by mode.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <ProvenanceBadge kind="verified-fact" />
            <ProvenanceBadge kind="demo-data" />
          </div>
        </div>
        <Suspense
          fallback={
            <div className="flex h-[420px] items-center justify-center text-[12px] text-faint">
              <div className="skeleton h-[380px] w-full rounded-xl" />
            </div>
          }
        >
          <WorldMap
            key={mapKey}
            projects={state.projects}
            initialMode={mapMode}
            initialSelectedId={assetId}
            onOpenProject={(id) => navigate(`/portfolio/${id}`)}
            onOpenEvidence={(sid) => openEvidence(sid)}
          />
        </Suspense>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Charts, priority decisions and activity                           */}
      {/* ------------------------------------------------------------------ */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <SectionCard
          className="xl:col-span-2"
          title="Global power demand outlook"
          subtitle="Illustrative demand paths for the six demonstration regions, summed. Not an IEA, EIA or BP forecast."
          action={
            <div className="flex items-center gap-2">
              <Badge tone="lime">DEMO DATA</Badge>
              <Link to="/intelligence" className="text-[11.5px] font-medium text-lime hover:underline">
                Region detail →
              </Link>
            </div>
          }
        >
          <div className="mb-2 flex flex-wrap gap-4 text-[11.5px] text-muted">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-sm bg-teal" /> Historical (2019–2025)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-sm bg-lime" /> Base path
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-sm bg-sky" /> High / low paths
            </span>
          </div>
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={demandData} margin={{ top: 8, right: 8, bottom: 0, left: -10 }}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="year" {...AXIS_PROPS} interval={4} />
                <YAxis {...AXIS_PROPS} tickFormatter={(v: number) => `${Math.round(v / 1000)}k`} width={48} />
                <Tooltip
                  content={
                    <ChartTooltip
                      heading={(l) => `Year ${l} · TWh`}
                      format={(v) => `${fmtNum(v, 0)} TWh`}
                    />
                  }
                />
                <ReferenceLine x={FORECAST_START_YEAR} stroke="var(--c-amber)" strokeDasharray="4 3" label={{ value: 'Forecast start', position: 'insideTopRight', fill: 'var(--c-amber)', fontSize: 10 }} />
                <Area type="monotone" dataKey="high" name="High path" stroke="var(--c-sky)" strokeDasharray="4 3" fill="var(--c-sky)" fillOpacity={0.06} strokeWidth={1.4} dot={false} isAnimationActive={false} />
                <Area type="monotone" dataKey="low" name="Low path" stroke="var(--c-sky)" strokeDasharray="4 3" fill="transparent" strokeWidth={1.4} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="base" name="Base path" stroke="var(--c-lime)" strokeWidth={2.4} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="historical" name="Historical" stroke="var(--c-teal)" strokeWidth={2.2} dot={{ r: 2 }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 text-[11.5px] leading-snug text-muted sm:grid-cols-3">
            <p>
              <span className="font-semibold text-ink">Base {horizon}:</span> {demandEnd?.base ? `${fmtNum(demandEnd.base, 0)} TWh` : '—'}
              {demandGrowth !== null ? ` (${fmtSignedPct(demandGrowth)} vs 2025)` : ''}
            </p>
            <p>
              <span className="font-semibold text-ink">High–low range {horizon}:</span>{' '}
              {demandEnd?.high && demandEnd?.low ? `${fmtNum(demandEnd.low, 0)}–${fmtNum(demandEnd.high, 0)} TWh` : '—'}
            </p>
            <p className="text-faint">Horizon follows the top-bar selector ({horizon}).</p>
          </div>
        </SectionCard>

        <SectionCard
          title="Portfolio allocation"
          subtitle="Capital committed by asset class — synthetic portfolio"
          action={<Badge tone="lime">DEMO DATA</Badge>}
        >
          {allocation.length === 0 ? (
            <EmptyState icon={<Gauge size={18} />} title="No committed projects" body="Add or commit a demonstration project to see the allocation." />
          ) : (
            <>
              <div className="relative mx-auto h-[190px] w-full max-w-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={allocation} dataKey="capital" nameKey="assetType" innerRadius={58} outerRadius={84} paddingAngle={2} stroke="var(--c-panel)" strokeWidth={2} isAnimationActive={false}>
                      {allocation.map((_, i) => (
                        <Cell key={i} fill={ASSET_COLORS[i % ASSET_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip format={(v) => fmtUsdM(v)} />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10.5px] uppercase tracking-wide text-faint">Committed</span>
                  <span className="tnum text-[19px] font-semibold text-ink">{fmtUsdM(allocationTotal)}</span>
                </div>
              </div>
              <ul className="mt-3 space-y-1.5">
                {allocation.map((r, i) => (
                  <li key={r.assetType} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: ASSET_COLORS[i % ASSET_COLORS.length] }} />
                      <span className="truncate text-muted">{r.assetType}</span>
                    </span>
                    <span className="tnum shrink-0 font-medium text-ink">
                      {fmtUsdM(r.capital)} <span className="text-faint">· {fmtPct(r.capital / allocationTotal, 0)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </SectionCard>

        <SectionCard
          className="xl:col-span-2"
          title="Priority decisions"
          subtitle="Ranked by status weight, modeled value at stake and scenario spread — demonstration records"
          action={
            <Link to="/decisions" className="text-[11.5px] font-medium text-lime hover:underline">
              All decisions →
            </Link>
          }
        >
          {prio.length === 0 ? (
            <EmptyState icon={<CheckCircle2 size={18} />} title="No active decisions" body="Create a decision in Decision Studio to see it prioritised here." />
          ) : (
            <ul className="space-y-2">
              {prio.map((p) => (
                <li key={p.decision.id}>
                  <button
                    type="button"
                    onClick={() => navigate(`/decisions/${p.decision.id}`)}
                    className="group flex w-full items-start gap-3 rounded-xl border border-line bg-panel2 p-3 text-left transition-colors hover:border-linestrong"
                  >
                    <span className="tnum flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg bg-[var(--c-lime-soft)] text-[14px] font-bold text-lime">
                      {p.score}
                      <span className="text-[8.5px] font-medium uppercase tracking-wide text-faint">score</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-semibold leading-snug text-ink group-hover:underline">{p.decision.title}</span>
                        <StatusBadge label={p.decision.status} tone={p.decision.status === 'In review' ? 'amber' : p.decision.status === 'Draft' ? 'sky' : p.decision.status === 'Approved for further assessment' ? 'teal' : p.decision.status === 'Changes requested' ? 'rose' : 'muted'} />
                      </span>
                      <span className="mt-1 block text-[11.5px] leading-snug text-muted">{p.reasons.join(' · ')}</span>
                      <span className="mt-1 block text-[11px] text-faint">
                        {p.decision.id.toUpperCase()} · {p.decision.scenarioIds.length} linked scenario{p.decision.scenarioIds.length === 1 ? '' : 's'} · updated {fmtRelativeTime(p.decision.updatedAt)}
                      </span>
                    </span>
                    <ArrowRight size={14} className="mt-1 shrink-0 text-faint transition-colors group-hover:text-lime" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Recent activity"
          subtitle="Persisted locally in this workspace"
          action={
            <Link to="/activity" className="text-[11.5px] font-medium text-lime hover:underline">
              View all →
            </Link>
          }
        >
          {state.activities.length === 0 ? (
            <EmptyState icon={<Sparkles size={18} />} title="No activity yet" body="Actions you take are logged here with persona and timestamp." />
          ) : (
            <ul className="space-y-2.5">
              {state.activities.slice(0, 5).map((a) => (
                <li key={a.id} className="flex items-start gap-2.5">
                  <span className="mt-1 shrink-0">
                    <span className={clsx('block h-2 w-2 rounded-full', a.type.startsWith('decision.approved') || a.type.startsWith('source.refreshed') ? 'bg-teal' : a.type.startsWith('decision.changes') ? 'bg-rose' : a.type.startsWith('decision.submitted') ? 'bg-amber' : 'bg-sky')} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] leading-snug text-ink">{a.summary}</p>
                    <p className="mt-0.5 text-[11px] text-faint">
                      {fmtRelativeTime(a.timestamp)} · {a.persona} · {a.type}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Recommended actions + guided demos                                 */}
      {/* ------------------------------------------------------------------ */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionCard
          className="lg:col-span-2"
          title="Recommended next actions"
          subtitle="Calculated from current workspace data for the active persona"
          action={<Badge tone="lime">{state.persona === 'project-manager' ? 'Project Manager' : state.persona === 'analyst' ? 'Analyst' : 'Executive'} view</Badge>}
        >
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {actions.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => navigate(a.route)}
                className={clsx(
                  'group flex flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors',
                  a.tone === 'lime' ? 'border-[var(--c-lime)]/30 bg-[var(--c-lime-soft)] hover:border-[var(--c-lime)]/60' : a.tone === 'amber' ? 'border-[var(--c-amber)]/25 bg-[var(--c-amber-soft)] hover:border-[var(--c-amber)]/50' : 'border-[var(--c-sky)]/25 bg-[var(--c-sky-soft)] hover:border-[var(--c-sky)]/50',
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="text-[12.5px] font-semibold leading-snug text-ink">{a.label}</span>
                  <ArrowUpRight size={14} className="mt-0.5 shrink-0 text-muted transition-colors group-hover:text-ink" />
                </span>
                <span className="text-[11.5px] leading-snug text-muted">{a.detail}</span>
              </button>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-snug text-faint">
            Switch persona in the sidebar footer to change default emphasis and these recommended actions.
          </p>
        </SectionCard>

        <SectionCard title="Guided demos" subtitle="Non-locking walkthroughs on real app data — exit any time with Esc" action={<Compass size={15} className="text-lime" />}>
          <div className="space-y-2.5">
            {tours.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => startTour(t.id)}
                className="group flex w-full items-start gap-3 rounded-xl border border-line bg-panel2 p-3 text-left transition-colors hover:border-[var(--c-lime)]/50"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lime text-limeink">
                  <Play size={14} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-semibold text-ink group-hover:underline">
                    {t.name} <Badge tone="muted">{t.minutes}</Badge>
                    <Badge tone="muted">{t.steps.length} steps</Badge>
                  </span>
                  <span className="mt-1 block text-[11.5px] leading-snug text-muted">{t.description}</span>
                </span>
              </button>
            ))}
          </div>
          <Callout tone="lime" icon={<Sparkles size={14} />} className="mt-3">
            <span className="text-[11.5px] leading-snug">
              New here? Start the <span className="font-semibold text-ink">BP intelligence demo</span> for the verified-facts → strategy → hypothetical options → cited brief
              journey, or the <span className="font-semibold text-ink">Portfolio workflow</span> to follow one synthetic project to a reviewed decision.
            </span>
          </Callout>
        </SectionCard>
      </section>
    </div>
  );
}

function byYearBase(data: Array<{ year: number; base: number | null; historical: number | null }>, year: number): number | null {
  const row = data.find((d) => d.year === year);
  return row ? row.base ?? row.historical : null;
}

function PortfolioKpi({
  label,
  value,
  tooltip,
  current,
  baseline,
  higherIsBetter,
  spark,
  tone,
  suffix,
}: {
  label: string;
  value: string;
  tooltip: string;
  current: number;
  baseline: number;
  higherIsBetter: boolean;
  spark: number[];
  tone: 'lime' | 'sky' | 'teal' | 'amber' | 'rose';
  suffix?: string;
}) {
  const diff = current - baseline;
  const pct = baseline !== 0 ? diff / Math.abs(baseline) : null;
  const good = diff === 0 ? null : higherIsBetter ? diff > 0 : diff < 0;
  const Icon = diff === 0 ? Minus : diff > 0 ? ArrowUpRight : ArrowDownRight;
  const color = good === null ? 'text-muted' : good ? 'text-teal' : 'text-amber';
  return (
    <div className="card flex flex-col gap-2 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
        <InfoTip content={tooltip} side="bottom" wide />
      </div>
      <p className="tnum text-[23px] font-semibold leading-none tracking-tight text-ink">{value}</p>
      <div className="flex items-end justify-between gap-2">
        <div className={clsx('flex items-start gap-1 text-[11.5px] leading-tight', color)}>
          <Icon size={13} className="mt-0.5 shrink-0" />
          <span className="tnum">
            {diff === 0 ? 'At seed baseline' : `${higherIsBetter === diff > 0 ? '+' : '−'}${Math.abs(pct ?? 0) * 100 < 0.05 ? '<0.1' : fmtPct(Math.abs(pct ?? 0), 1).replace('%', '')}% vs baseline`}
            {suffix && diff === 0 ? ` · ${suffix}` : ''}
          </span>
        </div>
        <Sparkline values={spark.length > 1 ? spark : [0, ...spark]} tone={tone} label={`${label} by start-year cohort`} />
      </div>
      {diff === 0 && suffix ? <p className="text-[10.5px] text-faint">{suffix}</p> : null}
    </div>
  );
}
