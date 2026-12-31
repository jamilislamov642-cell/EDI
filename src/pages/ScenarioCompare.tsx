import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Check,
  ChevronDown,
  Download,
  FlaskConical,
  Info,
  RotateCcw,
  Scale,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { Badge, Button, Callout, EmptyState } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { AXIS_PROPS, ChartTooltip, GRID_PROPS, SERIES_COLORS } from '@/components/charts';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { compareScenarios, describeReversalConditions, normalizeWeights, PRIORITY_PRESETS, type CompareItem } from '@/domain/scoring';
import { monteCarloNPV } from '@/domain/finance';
import { isLevelizedCostEligible, resultForScenario } from '@/domain/seed';
import { downloadTextFile, scenariosCsv } from '@/domain/export';
import { fmtEmissions, fmtIntensity, fmtMWh, fmtNum, fmtPct, fmtPrice, fmtUsdM } from '@/domain/format';
import type { PriorityMode, PriorityWeights, Scenario, ScenarioAssumptions } from '@/types/models';

const MAX_COMPARE = 4;
const MODES: PriorityMode[] = ['financial', 'emissions', 'capital-efficiency', 'balanced'];

const WEIGHT_FIELDS: Array<{ key: keyof PriorityWeights; label: string; description: string }> = [
  { key: 'financial', label: 'Financial value', description: 'Modeled NPV — higher is better' },
  { key: 'emissions', label: 'Lower emissions', description: 'Lifetime operational emissions — lower is better' },
  { key: 'capitalEfficiency', label: 'Capital efficiency', description: 'NPV per dollar of capital — higher is better' },
];

function sameWeights(a: PriorityWeights, b: PriorityWeights): boolean {
  return Math.abs(a.financial - b.financial) < 1e-9 && Math.abs(a.emissions - b.emissions) < 1e-9 && Math.abs(a.capitalEfficiency - b.capitalEfficiency) < 1e-9;
}

export default function ScenarioCompare() {
  const { state, dispatch, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlIds = (searchParams.get('ids') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const requested = urlIds.length > 0 ? urlIds : state.compareIds;
  const selectedIds = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of requested) {
      if (!seen.has(id) && state.scenarios.some((s) => s.id === id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out.slice(0, MAX_COMPARE);
  }, [requested, state.scenarios]);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [mode, setMode] = useState<PriorityMode>('financial');
  const [weights, setWeights] = useState<PriorityWeights>(() => ({ ...PRIORITY_PRESETS.financial.weights }));

  const projectById = useMemo(() => new Map(state.projects.map((p) => [p.id, p])), [state.projects]);

  const selected = useMemo(
    () => selectedIds.map((id) => state.scenarios.find((s) => s.id === id)).filter((s): s is Scenario => Boolean(s)),
    [selectedIds, state.scenarios],
  );

  const items = useMemo<CompareItem[]>(
    () => selected.map((s) => ({ scenarioId: s.id, name: `${s.name} (${s.id.toUpperCase()})`, result: resultForScenario(s, state.projects) })),
    [selected, state.projects],
  );

  const nowIso = useMemo(() => new Date().toISOString(), []);

  const comparison = useMemo(() => compareScenarios(items, weights), [items, weights]);
  const reversal = useMemo(() => describeReversalConditions(comparison), [comparison]);
  const norm = normalizeWeights(weights);
  const enough = items.length >= 2;

  const uncertainty = useMemo(() => {
    if (!enough) return [];
    return selected.map((s) => {
      const project = projectById.get(s.projectId);
      const mc = monteCarloNPV(s.id, s.assumptions, { levelizedCostEligible: isLevelizedCostEligible(project?.assetType ?? 'Solar') }, 400);
      return { scenarioId: s.id, name: `${s.name} (${s.id.toUpperCase()})`, mc };
    });
  }, [selected, projectById, enough]);

  const cumulativeData = useMemo(() => {
    const years = new Set<number>();
    items.forEach((it) => it.result.years.forEach((y) => years.add(y.calendarYear)));
    return [...years]
      .sort((a, b) => a - b)
      .map((yr) => {
        const row: Record<string, number | null> = { year: yr };
        items.forEach((it, idx) => {
          const y = it.result.years.find((yy) => yy.calendarYear === yr);
          row[`s${idx}`] = y ? y.cumulativeDiscountedCashFlow : null;
        });
        return row;
      });
  }, [items]);

  function setIds(ids: string[]) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('ids', ids.join(','));
        return next;
      },
      { replace: true },
    );
    dispatch({ type: 'compare/set', ids });
  }

  function toggle(id: string) {
    if (selectedIds.includes(id)) {
      setIds(selectedIds.filter((x) => x !== id));
    } else if (selectedIds.length >= MAX_COMPARE) {
      toast(`You can compare up to ${MAX_COMPARE} scenarios at once. Remove one first.`, 'warning');
    } else {
      setIds([...selectedIds, id]);
    }
  }

  function chooseMode(m: PriorityMode) {
    setMode(m);
    setWeights({ ...PRIORITY_PRESETS[m].weights });
  }

  function setWeight(key: keyof PriorityWeights, value: number) {
    setWeights((w) => ({ ...w, [key]: Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0)) }));
  }

  function resetWeights() {
    setWeights({ ...PRIORITY_PRESETS[mode].weights });
  }

  function exportCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`edi-scenario-comparison-${stamp}.csv`, scenariosCsv(selected, state.projects), 'text/csv');
    toast(`Exported ${selected.length} compared scenarios with assumptions and outputs to CSV.`, 'success');
  }

  const rowById = useMemo(() => new Map(comparison.rows.map((r) => [r.scenarioId, r])), [comparison.rows]);
  const ranked = useMemo(() => [...comparison.rows].sort((a, b) => a.rank - b.rank), [comparison.rows]);
  const bestName = (id: string | null) => {
    const it = items.find((i) => i.scenarioId === id);
    return it ? it.name : null;
  };
  const customWeights = !sameWeights(weights, PRIORITY_PRESETS[mode].weights);

  const npvChart = items.map((it) => ({ id: it.scenarioId, name: it.name, npv: it.result.npv }));
  const emissionsChart = items.map((it) => ({ id: it.scenarioId, name: it.name, mt: it.result.lifetimeEmissions / 1e6 }));
  const capitalChart = items.map((it) => ({ id: it.scenarioId, name: it.name, capital: it.result.capitalRequirement }));

  const assumptionRows: Array<{ label: string; key: keyof ScenarioAssumptions; format: (a: ScenarioAssumptions) => string }> = [
    { label: 'Start year', key: 'startYear', format: (a) => String(a.startYear) },
    { label: 'Analysis horizon', key: 'analysisYears', format: (a) => `${a.analysisYears} years` },
    { label: 'Construction delay', key: 'constructionDelay', format: (a) => `${a.constructionDelay} year${a.constructionDelay === 1 ? '' : 's'}` },
    { label: 'Discount rate', key: 'discountRate', format: (a) => fmtPct(a.discountRate, 2) },
    { label: 'Initial capital cost', key: 'initialCapex', format: (a) => fmtUsdM(a.initialCapex) },
    { label: 'Capex adjustment', key: 'capexAdjustment', format: (a) => `${(a.capexAdjustment * 100).toFixed(1)}%` },
    { label: 'Annual operating cost', key: 'annualOpex', format: (a) => fmtUsdM(a.annualOpex) },
    { label: 'Opex inflation', key: 'opexInflation', format: (a) => fmtPct(a.opexInflation, 2) },
    { label: 'Annual output', key: 'annualOutput', format: (a) => fmtMWh(a.annualOutput) },
    { label: 'Energy price', key: 'energyPrice', format: (a) => fmtPrice(a.energyPrice, 'MWh') },
    { label: 'Demand growth', key: 'demandGrowth', format: (a) => fmtPct(a.demandGrowth, 2) },
    { label: 'Output degradation', key: 'outputDegradation', format: (a) => fmtPct(a.outputDegradation, 2) },
    { label: 'Carbon price', key: 'carbonPrice', format: (a) => fmtPrice(a.carbonPrice, 'tCO2e') },
    { label: 'Emissions intensity', key: 'emissionsIntensity', format: (a) => `${a.emissionsIntensity.toFixed(3)} tCO2e/MWh` },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/scenario-lab" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted transition-colors hover:text-ink">
          <ArrowLeft size={14} /> Back to Scenario Lab
        </Link>
        <Button size="sm" variant="secondary" icon={<Download size={13} />} onClick={exportCsv} disabled={selected.length === 0}>
          Export CSV
        </Button>
      </div>

      {/* Selection + weights */}
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="kicker flex items-center gap-1.5">
              <BarChart3 size={12} /> Scenario comparison <Badge tone="lime">DEMO DATA</Badge> <Badge tone="amber">MODEL OUTPUT</Badge>
            </p>
            <h2 className="section-title mt-1">Compare 2–4 scenarios side by side</h2>
            <p className="mt-0.5 max-w-3xl text-[12px] leading-snug text-muted">
              Scenario results are engine outputs from synthetic assumptions. Comparisons are most meaningful between scenarios built on the same project, because timings and capital
              bases line up.
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {selected.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--c-lime)]/50 bg-[var(--c-lime-soft)] px-2.5 py-1.5 text-[12.5px] font-medium text-lime">
              {s.name} <span className="tnum text-[11px] opacity-80">({s.id.toUpperCase()})</span>
              <button type="button" onClick={() => toggle(s.id)} aria-label={`Remove ${s.name} from comparison`} className="rounded px-0.5 text-lime/80 hover:text-ink">
                ×
              </button>
            </span>
          ))}
          <div className="relative">
            <Button size="sm" variant="secondary" icon={<ChevronDown size={13} />} onClick={() => setPickerOpen((v) => !v)} aria-expanded={pickerOpen} aria-haspopup="true">
              {selected.length === 0 ? 'Choose scenarios' : `Change selection (${selected.length}/${MAX_COMPARE})`}
            </Button>
            {pickerOpen ? (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setPickerOpen(false)} aria-hidden="true" />
                <div className="fade-in absolute left-0 z-20 mt-1.5 max-h-[340px] w-[min(380px,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-linestrong bg-panel3 p-2 shadow-2xl" role="group" aria-label="Choose scenarios to compare">
                  <p className="kicker px-1.5 pb-1.5">Scenarios ({selected.length}/{MAX_COMPARE} selected)</p>
                  {state.scenarios.map((s) => {
                    const proj = projectById.get(s.projectId);
                    const on = selectedIds.includes(s.id);
                    const disabled = !on && selectedIds.length >= MAX_COMPARE;
                    return (
                      <label
                        key={s.id}
                        className={clsx(
                          'flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-[12.5px]',
                          disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:bg-panel2',
                        )}
                      >
                        <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--c-lime)]" checked={on} disabled={disabled} onChange={() => toggle(s.id)} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-ink">
                            {s.name} <span className="font-normal text-faint">({s.id.toUpperCase()})</span>
                          </span>
                          <span className="block truncate text-[11px] text-faint">{proj ? `${proj.name} · ${proj.assetType}` : 'Unknown project'}</span>
                        </span>
                        <Badge tone={s.isDemoPreset ? 'sky' : 'lime'}>{s.isDemoPreset ? 'Preset' : 'User'}</Badge>
                      </label>
                    );
                  })}
                </div>
              </>
            ) : null}
          </div>
        </div>

        {/* Priority weighting */}
        <div className="mt-4 rounded-xl border border-line bg-panel2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[13px] font-semibold text-ink">Priority weighting</p>
              <p className="text-[11.5px] text-muted">Choose a preset or move the sliders. Weights are normalized to 100% and drive the ranking below — change them to see how the recommendation moves.</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div role="group" aria-label="Priority preset" className="inline-flex max-w-full flex-wrap rounded-[10px] border border-line bg-bg p-0.5">
                {MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => chooseMode(m)}
                    title={PRIORITY_PRESETS[m].description}
                    className={clsx(
                      'rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap',
                      mode === m ? 'bg-[var(--c-lime-soft)] text-lime shadow-sm' : 'text-muted hover:text-ink',
                    )}
                  >
                    {PRIORITY_PRESETS[m].label}
                  </button>
                ))}
              </div>
              {customWeights ? (
                <Button size="sm" variant="ghost" icon={<RotateCcw size={12} />} onClick={resetWeights}>
                  Reset to preset
                </Button>
              ) : null}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
            {WEIGHT_FIELDS.map((f) => (
              <div key={f.key}>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={`w-${f.key}`} className="text-[12.5px] font-medium text-ink">
                    {f.label}
                  </label>
                  <span className="tnum text-[12px] text-muted">
                    <span className="font-semibold text-ink">{weights[f.key].toFixed(0)}</span> → {fmtPct(norm[f.key], 0)}
                  </span>
                </div>
                <input
                  id={`w-${f.key}`}
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={weights[f.key]}
                  onChange={(e) => setWeight(f.key, Number(e.target.value))}
                  className="mt-1.5 w-full accent-[var(--c-lime)]"
                  aria-valuetext={`${f.label}: raw weight ${weights[f.key].toFixed(0)}, normalized ${fmtPct(norm[f.key], 0)}`}
                />
                <p className="text-[11px] text-faint">{f.description}</p>
              </div>
            ))}
          </div>
          {customWeights ? (
            <p className="mt-2 text-[11.5px] text-amber">
              Custom weights — based on the “{PRIORITY_PRESETS[mode].label}” preset but adjusted. Effective normalized weights: financial {fmtPct(norm.financial, 1)}, emissions{' '}
              {fmtPct(norm.emissions, 1)}, capital efficiency {fmtPct(norm.capitalEfficiency, 1)}.
            </p>
          ) : null}
        </div>
      </div>

      {!enough ? (
        <div className="card">
          <EmptyState
            icon={<FlaskConical size={20} />}
            title="Select at least two scenarios to compare"
            body="Use the selector above to pick two to four scenarios from the Scenario Lab. Try the seeded North Sea Wind Phase 1 templates (s01–s03) for a ready-made comparison."
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  const defaults = ['s01', 's02', 's03'].filter((id) => state.scenarios.some((s) => s.id === id));
                  if (defaults.length >= 2) setIds(defaults);
                }}
              >
                Compare Base, High Demand and Capital Cost Pressure
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {/* KPI table */}
          <section id="compare-table" className="card p-0" aria-label="Scenario comparison table">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h3 className="text-[13.5px] font-semibold text-ink">KPI comparison</h3>
                <p className="mt-0.5 text-[11.5px] text-muted">Best value on each metric is marked. Rank and weighted score use the priority weights above.</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone="teal">Best NPV: {bestName(comparison.bestBy.financial) ?? 'tie'}</Badge>
                <Badge tone="sky">Lowest emissions: {bestName(comparison.bestBy.emissions) ?? 'tie'}</Badge>
                <Badge tone="amber">Best capital efficiency: {bestName(comparison.bestBy.capitalEfficiency) ?? 'tie'}</Badge>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th scope="col">Scenario</th>
                    <th scope="col" className="text-right">Rank / score</th>
                    <th scope="col" className="text-right">NPV</th>
                    <th scope="col" className="text-right">Lifetime operational emissions</th>
                    <th scope="col" className="text-right">Capital requirement</th>
                    <th scope="col" className="text-right">Capital efficiency</th>
                    <th scope="col" className="text-right">Payback</th>
                    <th scope="col" className="text-right">Levelized cost</th>
                    <th scope="col" className="text-right">Lifetime output</th>
                    <th scope="col" className="text-right">Emissions intensity</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((row) => {
                    const sc = selected.find((s) => s.id === row.scenarioId);
                    const res = items.find((i) => i.scenarioId === row.scenarioId)?.result;
                    const proj = sc ? projectById.get(sc.projectId) : undefined;
                    const lcoeEligible = isLevelizedCostEligible(proj?.assetType ?? 'Solar');
                    if (!res) return null;
                    return (
                      <tr key={row.scenarioId} className={clsx(row.isBestOverall && 'bg-[var(--c-lime-soft)]/35')}>
                        <td>
                          <Link to={`/scenario-lab/${row.scenarioId}`} className="font-medium text-ink hover:text-lime hover:underline">
                            {row.name}
                          </Link>
                          <span className="block text-[11px] text-faint">{proj ? `${proj.name} · ${proj.assetType}` : 'Unknown project'}</span>
                        </td>
                        <td className="text-right">
                          <span className={clsx('tnum inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[12px] font-semibold', row.isBestOverall ? 'bg-[var(--c-lime-soft)] text-lime' : 'bg-panel3 text-ink')}>
                            #{row.rank}
                            {row.isBestOverall ? <Sparkles size={11} /> : null}
                          </span>
                          <span className="tnum mt-0.5 block text-[11px] text-muted">{row.score.toFixed(1)}/100</span>
                        </td>
                        <BestCell best={row.best.financial} value={fmtUsdM(row.npv)} tone={row.npv >= 0 ? 'ink' : 'amber'} />
                        <BestCell best={row.best.emissions} value={fmtEmissions(row.lifetimeEmissions)} />
                        <td className="tnum whitespace-nowrap text-right">{fmtUsdM(row.capitalRequirement)}</td>
                        <BestCell best={row.best.capitalEfficiency} value={row.capitalEfficiency === null ? 'n/a' : `${row.capitalEfficiency.toFixed(2)}×`} />
                        <td className="tnum whitespace-nowrap text-right text-muted">{res.paybackPeriodYears === null ? <span className="text-amber">Not reached</span> : `${res.paybackPeriodYears} yrs`}</td>
                        <td className="tnum whitespace-nowrap text-right text-muted">
                          {res.levelizedCost === null ? <span title={lcoeEligible ? 'No discounted output' : 'Levelized cost not meaningful for this asset class'}>n/a</span> : fmtPrice(res.levelizedCost, 'MWh')}
                        </td>
                        <td className="tnum whitespace-nowrap text-right text-muted">{fmtMWh(res.lifetimeOutput)}</td>
                        <td className="tnum whitespace-nowrap text-right text-muted">{res.lifetimeEmissionsIntensity === null ? 'n/a' : fmtIntensity(res.lifetimeEmissionsIntensity, 'MWh')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {comparison.tied ? (
              <p className="border-t border-line px-4 py-2 text-[12px] text-amber">Top two scenarios are effectively tied on the current weighting — treat the ranking as a tie and review the underlying metrics.</p>
            ) : null}
          </section>

          {/* Recommendation + reversal */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
            <SectionCard
              title="Recommendation under current weighting"
              subtitle={`Generated ${new Date(nowIso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · model output, not investment advice`}
              action={<Badge tone="lime">MODEL ESTIMATE</Badge>}
              className="border-[var(--c-lime)]/35"
            >
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--c-lime-soft)] text-lime">
                  <Scale size={20} />
                </div>
                <div className="min-w-0">
                  <p className="kicker">Preferred scenario</p>
                  <p className="text-[17px] font-semibold leading-tight text-ink">{bestName(comparison.preferredScenarioId) ?? '—'}</p>
                </div>
                <div className="ml-auto rounded-xl border border-line bg-panel2 px-3 py-1.5 text-right">
                  <p className="kicker">Weighted score</p>
                  <p className="tnum text-[18px] font-semibold text-lime">{comparison.rows.find((r) => r.isBestOverall)?.score.toFixed(1) ?? '—'}<span className="text-[12px] font-normal text-muted">/100</span></p>
                </div>
              </div>
              <p className="mt-3 text-[13px] leading-relaxed text-ink/90">
                Under the current priority weighting (financial {fmtPct(norm.financial, 0)} · emissions {fmtPct(norm.emissions, 0)} · capital efficiency {fmtPct(norm.capitalEfficiency, 0)}),{' '}
                <span className="font-semibold text-ink">{bestName(comparison.preferredScenarioId) ?? 'the leading scenario'}</span> ranks first among the compared scenarios.
              </p>
              <div className="mt-3 space-y-1.5">
                {ranked.map((r) => (
                  <div key={r.scenarioId} className="flex items-center gap-2.5">
                    <span className="tnum w-5 shrink-0 text-[11.5px] font-semibold text-muted">#{r.rank}</span>
                    <span className="w-[38%] min-w-0 truncate text-[12px] text-ink" title={r.name}>
                      {r.name}
                    </span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-panel3">
                      <span className="block h-full rounded-full" style={{ width: `${Math.max(2, r.score)}%`, backgroundColor: r.isBestOverall ? 'var(--c-lime)' : 'var(--c-sky)' }} />
                    </span>
                    <span className="tnum w-12 shrink-0 text-right text-[12px] font-medium text-ink">{r.score.toFixed(1)}</span>
                  </div>
                ))}
              </div>
              {comparison.notes.length > 0 ? (
                <ul className="mt-3 list-disc space-y-0.5 pl-4 text-[11.5px] leading-snug text-muted">
                  {comparison.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-3 text-[11px] leading-snug text-faint">
                Ranking depends on the weights you choose. It is a transparent summary of modeled outputs on synthetic assumptions and implies no financial commitment or BP endorsement.
              </p>
            </SectionCard>

            <SectionCard title="What could reverse this recommendation" subtitle="Weight crossings and metric views where another scenario leads" action={<ShieldAlert size={15} className="text-amber" />}>
              <ul className="space-y-2">
                {reversal.map((c) => (
                  <li key={c} className="flex items-start gap-2 rounded-lg border border-line bg-panel2 px-2.5 py-2 text-[12px] leading-snug text-ink/85">
                    <Info size={13} className="mt-0.5 shrink-0 text-amber" />
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </SectionCard>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <SectionCard title="Net present value by scenario" subtitle="USD millions · higher is better" action={<Badge tone="amber">MODEL ESTIMATE</Badge>}>
              <ChartFrame height={230}>
                <BarChart data={npvChart} margin={{ top: 10, right: 8, bottom: 0, left: -4 }}>
                  <CartesianGrid {...GRID_PROPS} />
                  <XAxis dataKey="name" {...AXIS_PROPS} tick={{ fill: 'var(--chart-axis)', fontSize: 10 }} interval={0} />
                  <YAxis {...AXIS_PROPS} width={56} tickFormatter={(v: number) => `${(v / 1000).toFixed(1)}bn`} />
                  <Tooltip content={<ChartTooltip heading={(l) => String(l)} format={(v) => fmtUsdM(v)} />} />
                  <ReferenceLine y={0} stroke="var(--c-line-strong)" />
                  <Bar dataKey="npv" name="NPV" radius={[3, 3, 0, 0]} maxBarSize={64} isAnimationActive={false}>
                    {npvChart.map((c) => (
                      <Cell key={c.id} fill={c.id === comparison.preferredScenarioId ? 'var(--c-lime)' : c.npv < 0 ? 'var(--c-amber)' : 'var(--c-sky)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartFrame>
            </SectionCard>

            <SectionCard title="Cumulative discounted cash flow" subtitle="USD millions by calendar year, each scenario on its own timeline" action={<Badge tone="amber">MODEL ESTIMATE</Badge>}>
              <ChartFrame height={230}>
                <ComposedChart data={cumulativeData} margin={{ top: 10, right: 10, bottom: 0, left: -4 }}>
                  <CartesianGrid {...GRID_PROPS} />
                  <XAxis dataKey="year" {...AXIS_PROPS} interval={2} />
                  <YAxis {...AXIS_PROPS} width={56} tickFormatter={(v: number) => `${(v / 1000).toFixed(1)}bn`} />
                  <Tooltip content={<ChartTooltip heading={(l) => `Calendar year ${l}`} format={(v) => fmtUsdM(v)} />} />
                  <Legend wrapperStyle={{ fontSize: 10.5, color: 'var(--c-muted)' }} />
                  <ReferenceLine y={0} stroke="var(--c-line-strong)" strokeDasharray="4 3" />
                  {items.map((it, idx) => (
                    <Line key={it.scenarioId} type="monotone" dataKey={`s${idx}`} name={it.name} stroke={SERIES_COLORS[idx % SERIES_COLORS.length]} strokeWidth={2.2} dot={false} connectNulls={false} isAnimationActive={false} />
                  ))}
                </ComposedChart>
              </ChartFrame>
            </SectionCard>

            <SectionCard title="Lifetime operational emissions" subtitle="Million tCO2e over the modeled horizon · lower is better · operational boundary only" action={<Badge tone="amber">MODEL ESTIMATE</Badge>}>
              <ChartFrame height={210}>
                <BarChart data={emissionsChart} margin={{ top: 10, right: 8, bottom: 0, left: -4 }}>
                  <CartesianGrid {...GRID_PROPS} />
                  <XAxis dataKey="name" {...AXIS_PROPS} tick={{ fill: 'var(--chart-axis)', fontSize: 10 }} interval={0} />
                  <YAxis {...AXIS_PROPS} width={48} tickFormatter={(v: number) => `${v} Mt`} />
                  <Tooltip content={<ChartTooltip heading={(l) => String(l)} format={(v) => `${v.toFixed(2)} MtCO2e`} />} />
                  <Bar dataKey="mt" name="Lifetime emissions" radius={[3, 3, 0, 0]} maxBarSize={64} isAnimationActive={false}>
                    {emissionsChart.map((c) => (
                      <Cell key={c.id} fill={rowById.get(c.id)?.best.emissions ? 'var(--c-teal)' : 'var(--c-sky)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ChartFrame>
            </SectionCard>

            <SectionCard title="Capital requirement" subtitle="Adjusted capital at year 0, USD millions · lower is better for a given outcome" action={<Badge tone="amber">MODEL ESTIMATE</Badge>}>
              <ChartFrame height={210}>
                <BarChart data={capitalChart} margin={{ top: 10, right: 8, bottom: 0, left: -4 }}>
                  <CartesianGrid {...GRID_PROPS} />
                  <XAxis dataKey="name" {...AXIS_PROPS} tick={{ fill: 'var(--chart-axis)', fontSize: 10 }} interval={0} />
                  <YAxis {...AXIS_PROPS} width={56} tickFormatter={(v: number) => `${(v / 1000).toFixed(1)}bn`} />
                  <Tooltip content={<ChartTooltip heading={(l) => String(l)} format={(v) => fmtUsdM(v)} />} />
                  <Bar dataKey="capital" name="Capital requirement" fill="var(--c-sky)" radius={[3, 3, 0, 0]} maxBarSize={64} isAnimationActive={false} />
                </BarChart>
              </ChartFrame>
            </SectionCard>
          </div>

          {/* Normalized scoring explanation */}
          <SectionCard
            title="How the weighted score is calculated"
            subtitle="Transparent 0–100 normalized scoring across the compared set — every number can be reproduced from the table below"
            action={<Badge tone="sky">EXPLAINED</Badge>}
          >
            <div className="rounded-xl border border-line bg-panel2 px-3 py-2.5 text-[12.5px] leading-relaxed text-muted">
              <p>
                <span className="font-semibold text-ink">1 · Normalize each metric.</span> Within the compared scenarios, each metric is min–max scaled to 0–100. NPV: (value − min) ÷ (max −
                min) × 100 (higher is better). Lifetime operational emissions: (max − value) ÷ (max − min) × 100 (lower is better). Capital efficiency (NPV ÷ capital): (value − min) ÷ (max − min) ×
                100 (higher is better). If every compared scenario has the same value for a metric, each scores a neutral 50.
              </p>
              <p className="mt-1.5">
                <span className="font-semibold text-ink">2 · Weight and sum.</span> Weights are normalized to sum to 1 (current: financial {fmtPct(norm.financial, 1)}, emissions{' '}
                {fmtPct(norm.emissions, 1)}, capital efficiency {fmtPct(norm.capitalEfficiency, 1)}). Weighted score = 100 × (w<sub>financial</sub> × normalized NPV + w<sub>emissions</sub> ×
                normalized emissions + w<sub>capital</sub> × normalized capital efficiency). Ties are broken by higher NPV.
              </p>
            </div>

            <div className="mt-3 overflow-x-auto rounded-xl border border-line">
              <table className="table-base">
                <thead>
                  <tr>
                    <th scope="col">Scenario</th>
                    <th scope="col">Metric</th>
                    <th scope="col" className="text-right">Raw value</th>
                    <th scope="col" className="text-right">Normalized (0–100)</th>
                    <th scope="col" className="text-right">Weight</th>
                    <th scope="col" className="text-right">Contribution to score</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.flatMap((r) => [
                    ...r.breakdown.map((b, i) => (
                      <tr key={`${r.scenarioId}-${b.key}`}>
                        {i === 0 ? (
                          <td rowSpan={4} className="align-top">
                            <span className="font-medium text-ink">{r.name}</span>
                            <span className="mt-0.5 block text-[11px] text-faint">Rank #{r.rank}</span>
                          </td>
                        ) : null}
                        <td className="text-muted">{b.label}</td>
                        <td className="tnum text-right">{b.rawValue}</td>
                        <td className="tnum text-right">
                          <span className="inline-flex items-center gap-2">
                            <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-panel3 sm:inline-block">
                              <span className="block h-full rounded-full bg-sky" style={{ width: `${b.normalized * 100}%` }} />
                            </span>
                            {(b.normalized * 100).toFixed(1)}
                          </span>
                        </td>
                        <td className="tnum text-right">{fmtPct(b.weight, 1)}</td>
                        <td className="tnum text-right font-medium text-ink">{b.contribution.toFixed(1)}</td>
                      </tr>
                    )),
                    <tr key={`${r.scenarioId}-total`} className="bg-panel2/70 font-semibold">
                      <td colSpan={4} className="text-right text-ink">
                        Weighted score
                      </td>
                      <td className="tnum text-right text-muted">100%</td>
                      <td className="tnum text-right text-lime">{r.score.toFixed(1)}</td>
                    </tr>,
                  ])}
                </tbody>
              </table>
            </div>
          </SectionCard>

          {/* Assumption differences */}
          <SectionCard title="Assumption differences" subtitle="Where the compared scenarios actually differ — rows with different values are flagged" action={<Badge tone="lime">DEMO DATA</Badge>}>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="table-base">
                <thead>
                  <tr>
                    <th scope="col">Assumption</th>
                    {items.map((it) => (
                      <th key={it.scenarioId} scope="col" className="text-right">
                        {it.name}
                      </th>
                    ))}
                    <th scope="col" className="text-right">Differs</th>
                  </tr>
                </thead>
                <tbody>
                  {assumptionRows.map((row) => {
                    const vals = selected.map((s) => row.format(s.assumptions));
                    const differs = new Set(vals).size > 1;
                    return (
                      <tr key={row.key} className={clsx(differs && 'bg-[var(--c-amber-soft)]/25')}>
                        <td className={clsx('font-medium', differs ? 'text-ink' : 'text-muted')}>{row.label}</td>
                        {vals.map((v, i) => (
                          <td key={`${row.key}-${selected[i].id}`} className={clsx('tnum text-right', differs ? 'font-medium text-ink' : 'text-muted')}>
                            {v}
                          </td>
                        ))}
                        <td className="text-right">{differs ? <Badge tone="amber">Differs</Badge> : <span className="text-[11px] text-faint">same</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>

          {/* Uncertainty */}
          <SectionCard
            title="Uncertainty range per scenario"
            subtitle="Deterministic Monte Carlo, 400 iterations per scenario, seeded from the scenario ID — illustrative ranges, not forecasts"
            action={<Badge tone="amber">ILLUSTRATIVE · NOT A FORECAST</Badge>}
          >
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="table-base">
                <thead>
                  <tr>
                    <th scope="col">Scenario</th>
                    <th scope="col" className="text-right">P10 NPV</th>
                    <th scope="col" className="text-right">P50 NPV</th>
                    <th scope="col" className="text-right">P90 NPV</th>
                    <th scope="col" className="text-right">Probability NPV &lt; 0</th>
                    <th scope="col" className="text-right">Base NPV</th>
                  </tr>
                </thead>
                <tbody>
                  {uncertainty.map((u) => {
                    const baseNpv = items.find((i) => i.scenarioId === u.scenarioId)?.result.npv ?? 0;
                    return (
                      <tr key={u.scenarioId}>
                        <td className="font-medium text-ink">{u.name}</td>
                        <td className="tnum text-right text-amber">{fmtUsdM(u.mc.p10)}</td>
                        <td className="tnum text-right font-medium text-ink">{fmtUsdM(u.mc.p50)}</td>
                        <td className="tnum text-right text-teal">{fmtUsdM(u.mc.p90)}</td>
                        <td className={clsx('tnum text-right font-medium', u.mc.probabilityNegativeNpv > 0.5 ? 'text-amber' : 'text-ink')}>{fmtPct(u.mc.probabilityNegativeNpv, 1)}</td>
                        <td className="tnum text-right text-muted">{fmtUsdM(baseNpv)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] leading-snug text-faint">
              Each iteration draws energy price, capital expenditure, annual output, discount rate and carbon price from triangular distributions around the scenario’s base assumptions (±
              documented in the Scenario Lab methodology). Because the seed is derived from the scenario ID, results are reproducible; they describe model sensitivity, not real-world
              probability.
            </p>
          </SectionCard>

          <p className="px-1 text-[11px] leading-snug text-faint">
            All figures on this page are deterministic model estimates produced from synthetic demonstration assumptions. They are not BP financial results, BP guidance or investment
            advice. Scenario outputs: NPV {fmtNum(ranked[0]?.npv ?? 0)} USD m (leader).
          </p>
        </>
      )}
    </div>
  );
}

function BestCell({ best, value, tone }: { best: boolean; value: string; tone?: 'ink' | 'amber' }) {
  return (
    <td className={clsx('tnum whitespace-nowrap text-right font-medium', tone === 'amber' ? 'text-amber' : 'text-ink')}>
      <span className="inline-flex items-center gap-1">
        {value}
        {best ? (
          <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--c-teal-soft)] px-1 py-0.5 text-[10px] font-semibold text-teal" title="Best value on this metric among the compared scenarios">
            <Check size={10} /> Best
          </span>
        ) : null}
      </span>
    </td>
  );
}

function ChartFrame({ height, children }: { height: number; children: React.ReactElement }) {
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}
