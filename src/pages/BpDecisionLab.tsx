import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Calculator, Download, Info, RotateCcw, ShieldCheck, Target, Wallet } from 'lucide-react';
import { useApp } from '@/store/AppStore';
import { Badge, Button, Callout, InfoTip, Meter } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import {
  BP_LAB_DISCLAIMER,
  bpLabSummaryLine,
  defaultBpLabOptions,
  defaultBpLabState,
  evaluateBpLab,
  type BpLabRow,
} from '@/domain/bpLab';
import { PRIORITY_PRESETS, buildRecommendation, normalizeWeights } from '@/domain/scoring';
import { MARKET_INDICATORS, findFact, provenanceOfFact } from '@/domain/bpFacts';
import { PROVENANCE_META } from '@/types/models';
import { factValueText } from '@/domain/factFormat';
import { bpLabCsv, downloadTextFile } from '@/domain/export';
import { fmtEmissions, fmtIntensity, fmtNum, fmtSignedNum, fmtUsdM, fmtVolume } from '@/domain/format';
import type { BpLabOption, PriorityMode, PriorityWeights, ScenarioAssumptions, VolumeUnit } from '@/types/models';

type NumKey = Exclude<keyof ScenarioAssumptions, 'volumeUnit'>;

interface FieldDef {
  key: NumKey;
  label: string;
  unit: string;
  pct?: boolean;
  integer?: boolean;
  min: number;
  max: number;
  step?: number;
  hint?: string;
}

const PRICE_UNIT: Record<VolumeUnit, string> = { MMboe: 'boe', MMbbl: 'bbl', MWh: 'MWh' };
const VOLUME_UNIT_NOTE: Record<VolumeUnit, string> = {
  MMboe: 'million barrels of oil equivalent',
  MMbbl: 'million barrels',
  MWh: 'megawatt-hours',
};

function fieldDefs(unit: VolumeUnit): FieldDef[] {
  const pu = PRICE_UNIT[unit];
  return [
    { key: 'startYear', label: 'Start year (year 0)', unit: 'calendar year', integer: true, min: 2025, max: 2040 },
    { key: 'analysisYears', label: 'Analysis horizon', unit: 'years', integer: true, min: 1, max: 40 },
    { key: 'constructionDelay', label: 'Construction delay', unit: 'years', integer: true, min: 0, max: 10, hint: 'Delays first revenue; capex is still spent at year 0.' },
    { key: 'discountRate', label: 'Discount rate', unit: '%', pct: true, min: 0, max: 30, step: 0.25 },
    { key: 'initialCapex', label: 'Initial capital cost', unit: 'USD m', min: 0, max: 100000 },
    { key: 'capexAdjustment', label: 'Capex adjustment', unit: '%', pct: true, min: -90, max: 200, step: 1, hint: 'Applied to initial capital cost before year-0 discounting.' },
    { key: 'annualOpex', label: 'Annual operating cost', unit: 'USD m per year', min: 0, max: 10000, hint: 'Year 1 real terms; inflated by opex inflation.' },
    { key: 'opexInflation', label: 'Opex inflation', unit: '% per year', pct: true, min: -10, max: 30, step: 0.25 },
    { key: 'energyPrice', label: unit === 'MMbbl' ? 'Margin capture price' : 'Realised price', unit: `USD/${pu}`, min: 0, max: 500, hint: 'Flat in real terms.' },
    { key: 'annualOutput', label: 'Annual output', unit, min: 0, max: unit === 'MWh' ? 5000000 : 500, step: unit === 'MWh' ? 1000 : 0.1, hint: VOLUME_UNIT_NOTE[unit] },
    { key: 'demandGrowth', label: 'Volume growth', unit: '% per year', pct: true, min: -20, max: 20, step: 0.25 },
    { key: 'outputDegradation', label: 'Output degradation', unit: '% per year', pct: true, min: 0, max: 30, step: 0.25 },
    { key: 'carbonPrice', label: 'Carbon price', unit: 'USD/tCO2e', min: 0, max: 500 },
    { key: 'emissionsIntensity', label: 'Emissions intensity', unit: `tCO2e/${pu}`, min: 0, max: 2, step: 0.001, hint: 'Operational emissions only.' },
  ];
}

function displayValue(a: ScenarioAssumptions, def: FieldDef): number {
  const v = a[def.key];
  return def.pct ? Math.round(v * 100 * 10000) / 10000 : v;
}

/** Returns the stored value (decimal for percent fields) or null when invalid. */
function parseField(def: FieldDef, raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  if (def.integer && !Number.isInteger(n)) return null;
  if (n < def.min || n > def.max) return null;
  return def.pct ? n / 100 : n;
}

function optionDiffers(option: BpLabOption, defaults: BpLabOption[]): boolean {
  const d = defaults.find((x) => x.id === option.id);
  if (!d) return true;
  return JSON.stringify(d.assumptions) !== JSON.stringify(option.assumptions);
}

const WEIGHT_FIELDS: Array<{ key: keyof PriorityWeights; label: string; hint: string }> = [
  { key: 'financial', label: 'Financial value', hint: 'Modeled NPV' },
  { key: 'emissions', label: 'Lower emissions', hint: 'Lower lifetime operational emissions' },
  { key: 'capitalEfficiency', label: 'Capital efficiency', hint: 'NPV per dollar of capital' },
];

export default function BpDecisionLab() {
  const { state, dispatch, toast, openEvidence } = useApp();
  const lab = state.bpLab;
  const defaults = useMemo(() => defaultBpLabOptions(), []);
  const evaluation = useMemo(() => evaluateBpLab(lab), [lab]);
  const nowIso = useMemo(() => new Date().toISOString(), []);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const capexFrame = findFact(state.facts, 'guidance_2027_2030_capex_frame', '2027–2030');
  const brentSensitivity = MARKET_INDICATORS.find((m) => m.id === 'brent');
  const capexFrameProv = capexFrame ? provenanceOfFact(capexFrame) : null;

  function update(patch: Partial<typeof lab>) {
    dispatch({ type: 'bplab/update', bpLab: { ...lab, ...patch } });
  }

  function updateOptionAssumption(optionId: string, key: NumKey, value: number) {
    update({
      options: lab.options.map((o) => (o.id === optionId ? { ...o, assumptions: { ...o.assumptions, [key]: value } } : o)),
    });
  }

  function toggleOption(optionId: string) {
    const selected = lab.selectedOptionIds.includes(optionId);
    const next = selected ? lab.selectedOptionIds.filter((id) => id !== optionId) : [...lab.selectedOptionIds, optionId];
    update({ selectedOptionIds: next });
  }

  function resetOption(optionId: string) {
    const d = defaults.find((x) => x.id === optionId);
    if (!d) return;
    update({ options: lab.options.map((o) => (o.id === optionId ? { ...o, assumptions: { ...d.assumptions } } : o)) });
    setDrafts((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(next)) if (k.startsWith(`${optionId}.`)) delete next[k];
      return next;
    });
    toast(`${d.shortName} reset to the hypothetical defaults`, 'info');
  }

  function resetAll() {
    dispatch({ type: 'bplab/update', bpLab: defaultBpLabState() });
    setDrafts({});
    toast('Decision Lab reset to the hypothetical defaults', 'info');
  }

  function chooseMode(mode: PriorityMode) {
    update({ priorityMode: mode, priorityWeights: { ...PRIORITY_PRESETS[mode].weights } });
  }

  function setWeight(key: keyof PriorityWeights, value: number) {
    update({ priorityWeights: { ...lab.priorityWeights, [key]: value } });
  }

  function exportCsv() {
    const results = Object.fromEntries(evaluation.rows.map((r) => [r.option.id, r.result]));
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`edi-bp-decision-lab-${stamp}.csv`, bpLabCsv(lab.options, results), 'text/csv');
    toast('Decision Lab CSV exported', 'success');
  }

  const presetWeights = PRIORITY_PRESETS[lab.priorityMode].weights;
  const customWeights = WEIGHT_FIELDS.some((f) => Math.abs(lab.priorityWeights[f.key] - presetWeights[f.key]) > 1e-9);
  const normWeights = normalizeWeights(lab.priorityWeights);
  const wTotal = WEIGHT_FIELDS.reduce((s, f) => s + Math.max(0, lab.priorityWeights[f.key]), 0);

  const items = evaluation.selectedRows.map((r) => ({ scenarioId: r.option.id, name: r.option.shortName, result: r.result }));
  const recommendation = buildRecommendation(
    items,
    lab.priorityWeights,
    lab.priorityMode,
    nowIso,
    'Select at least one hypothetical option to generate a recommendation from the model outputs.',
  );
  const preferredRow = recommendation.comparison.rows.find((r) => r.isBestOverall);
  const preferredEval = evaluation.selectedRows.find((r) => r.option.id === preferredRow?.scenarioId);

  const budgetKey = 'budget';
  const budgetDraft = drafts[budgetKey];
  const budgetRaw = budgetDraft ?? String(lab.budget);
  const budgetParsed = Number(budgetRaw);
  const budgetValid = budgetRaw.trim() !== '' && Number.isFinite(budgetParsed) && budgetParsed >= 1 && budgetParsed <= 100000;

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="kicker">BP FINANCIAL DECISION LAB · HYPOTHETICAL</p>
            <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-ink">BP Financial Decision Lab</h1>
            <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
              Test how a hypothetical USD 1.0 billion discretionary budget could be split across three illustrative options. Every input is editable, results update live using the same
              deterministic engine as Scenario Lab, and nothing here is a BP project, budget, forecast or commitment.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={exportCsv}>
              Export CSV
            </Button>
            <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={resetAll}>
              Reset all to defaults
            </Button>
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <Badge tone="amber">HYPOTHETICAL INPUTS</Badge>
          <Badge tone="violet">DEMO DATA</Badge>
          <Badge tone="sky">MODEL OUTPUT · {evaluation.rows[0]?.result.calculationVersion ?? 'edi-fin'}</Badge>
        </div>
        <div className="mt-3">
          <Callout tone="amber" icon={<AlertTriangle size={16} />} title="Illustrative and hypothetical">
            <p className="text-[12.5px] leading-relaxed">{BP_LAB_DISCLAIMER}</p>
          </Callout>
        </div>
        <p className="mt-3 text-[12.5px] text-muted" aria-live="polite">
          {bpLabSummaryLine(evaluation)}
        </p>
      </section>

      {/* Options */}
      <SectionCard
        id="lab-options"
        title="Hypothetical options"
        subtitle="Three invented options sized to compete for the same hypothetical budget. Tick or untick an option to include it in the combined totals and recommendation."
        action={<Badge tone="sky">{lab.selectedOptionIds.length} of {evaluation.rows.length} selected</Badge>}
      >
        <div className="grid gap-3 lg:grid-cols-3">
          {evaluation.rows.map((row) => {
            const o = row.option;
            const r = row.result;
            const edited = optionDiffers(o, defaults);
            const pu = PRICE_UNIT[o.assumptions.volumeUnit];
            const cbId = `include-${o.id}`;
            return (
              <div key={o.id} className={`card-2 flex min-w-0 flex-col p-3.5 ${row.included ? 'ring-1 ring-lime/40' : 'opacity-80'}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-faint">{o.id.toUpperCase()} · HYPOTHETICAL</p>
                    <h3 className="mt-0.5 text-[14px] font-semibold leading-snug text-ink">{o.name}</h3>
                  </div>
                  <label htmlFor={cbId} className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-muted">
                    <input id={cbId} type="checkbox" className="h-4 w-4 accent-[var(--c-lime)]" checked={row.included} onChange={() => toggleOption(o.id)} />
                    Include
                  </label>
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{o.description}</p>

                <dl className="mt-3 grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-faint">Capital requirement</dt>
                    <dd className="tnum mt-0.5 text-[15px] font-semibold text-ink">{fmtUsdM(r.capitalRequirement, { digits: 1 })}</dd>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-faint">Modeled NPV</dt>
                    <dd className={`tnum mt-0.5 text-[15px] font-semibold ${r.npv >= 0 ? 'text-teal' : 'text-amber'}`}>{fmtUsdM(r.npv, { sign: true, digits: 1 })}</dd>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-faint">NPV per USD 1m</dt>
                    <dd className="tnum mt-0.5 text-[13.5px] font-semibold text-ink">{row.npvPerMillion === null ? '—' : `$${fmtNum(row.npvPerMillion, 2)}`}</dd>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-faint">Payback</dt>
                    <dd className="tnum mt-0.5 text-[13.5px] font-semibold text-ink">{r.paybackYear === null ? <span className="text-amber">Not reached</span> : `${r.paybackYear} (${r.paybackPeriodYears}y)`}</dd>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-faint">Lifetime output</dt>
                    <dd className="tnum mt-0.5 text-[13.5px] font-semibold text-ink">{fmtVolume(r.lifetimeOutput, o.assumptions.volumeUnit)}</dd>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <dt className="text-[10px] uppercase tracking-wide text-faint">Lifetime emissions</dt>
                    <dd className="tnum mt-0.5 text-[13.5px] font-semibold text-ink">{fmtEmissions(r.lifetimeEmissions, 1)}</dd>
                  </div>
                </dl>

                <div className="mt-3 flex-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Modeling notes</p>
                  <ul className="mt-1 space-y-1">
                    {o.contextNotes.map((n, i) => (
                      <li key={i} className="flex items-start gap-1.5 text-[11.5px] leading-snug text-muted">
                        <Info size={11} className="mt-[3px] shrink-0 text-faint" />
                        <span>{n}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                  <span className="inline-flex flex-wrap items-center gap-1">
                    <Badge tone={edited ? 'amber' : 'muted'}>{edited ? 'EDITED FROM DEFAULT' : 'DEFAULT ASSUMPTIONS'}</Badge>
                    <span className="text-[10.5px] text-faint">priced in USD/{pu}</span>
                  </span>
                  {edited ? (
                    <button type="button" onClick={() => resetOption(o.id)} className="inline-flex items-center gap-1 text-[11px] font-medium text-sky hover:underline">
                      <RotateCcw size={11} /> Reset option
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        {/* Budget */}
        <SectionCard
          id="lab-inputs"
          title="Hypothetical budget"
          subtitle="The USD 1.0 billion starting budget is invented for this prototype. Change it to see how many options fit."
          action={<Badge tone="violet">HYPOTHETICAL BUDGET</Badge>}
        >
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="lab-budget" className="label">
                Discretionary budget (USD m)
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[12px] text-faint">$</span>
                <input
                  id="lab-budget"
                  type="number"
                  min={1}
                  max={100000}
                  step={50}
                  value={budgetRaw}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setDrafts((p) => ({ ...p, [budgetKey]: raw }));
                    const n = Number(raw);
                    if (raw.trim() !== '' && Number.isFinite(n) && n >= 1 && n <= 100000) update({ budget: n });
                  }}
                  onBlur={() => setDrafts((p) => { const n = { ...p }; delete n[budgetKey]; return n; })}
                  className={`input tnum h-9 w-[150px] !pl-6 ${budgetValid ? '' : '!border-rose'}`}
                  aria-invalid={!budgetValid}
                  aria-describedby="lab-budget-hint"
                />
              </div>
              <p id="lab-budget-hint" className={`mt-1 text-[11px] ${budgetValid ? 'text-faint' : 'text-rose'}`}>
                {budgetValid ? `Shown as ${fmtUsdM(lab.budget, { digits: 2 })}` : 'Enter a budget between $1m and $100,000m'}
              </p>
            </div>
            <div className="flex flex-1 flex-wrap items-center gap-2">
              {[600, 800, 1000, 1260].map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    update({ budget: b });
                    setDrafts((p) => { const n = { ...p }; delete n[budgetKey]; return n; });
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium tnum transition-colors ${lab.budget === b ? 'border-lime/50 bg-lime/10 text-lime' : 'border-line text-muted hover:border-linestrong hover:text-ink'}`}
                >
                  {fmtUsdM(b, { digits: b === 1000 ? 1 : 2 })}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4">
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="font-medium text-ink">Budget utilisation</span>
              <span className={`tnum font-semibold ${evaluation.overBudget ? 'text-rose' : 'text-ink'}`}>{fmtNum(evaluation.utilization * 100, 0)}%</span>
            </div>
            <div className="mt-1.5">
              <Meter value={Math.min(1, evaluation.utilization)} tone={evaluation.overBudget ? 'rose' : evaluation.utilization > 0.85 ? 'amber' : 'lime'} height={8} label="Budget utilisation" />
            </div>
            <p className={`mt-1.5 text-[11.5px] ${evaluation.overBudget ? 'text-rose' : 'text-muted'}`}>
              {evaluation.selectedRows.length === 0
                ? 'No options selected.'
                : evaluation.overBudget
                  ? `Selected options exceed the budget by ${fmtUsdM(Math.abs(evaluation.remaining), { digits: 1 })}. Deselect an option or raise the budget to bring the selection inside it.`
                  : `${fmtUsdM(evaluation.remaining, { digits: 1 })} of the hypothetical budget remains unallocated.`}
            </p>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-2">
            <div className="rounded-lg bg-panel3/60 px-3 py-2">
              <dt className="text-[10.5px] uppercase tracking-wide text-faint">Selected capital</dt>
              <dd className="tnum mt-0.5 text-[15px] font-semibold text-ink">{fmtUsdM(evaluation.totalCapital, { digits: 1 })}</dd>
            </div>
            <div className="rounded-lg bg-panel3/60 px-3 py-2">
              <dt className="text-[10.5px] uppercase tracking-wide text-faint">Combined NPV</dt>
              <dd className={`tnum mt-0.5 text-[15px] font-semibold ${evaluation.totalNpv >= 0 ? 'text-teal' : 'text-amber'}`}>{fmtUsdM(evaluation.totalNpv, { sign: true, digits: 1 })}</dd>
            </div>
            <div className="rounded-lg bg-panel3/60 px-3 py-2">
              <dt className="text-[10.5px] uppercase tracking-wide text-faint">Blended capital efficiency</dt>
              <dd className="tnum mt-0.5 text-[15px] font-semibold text-ink">
                {evaluation.blendedCapitalEfficiency === null ? '—' : `${fmtNum(evaluation.blendedCapitalEfficiency, 2)}×`}
              </dd>
            </div>
            <div className="rounded-lg bg-panel3/60 px-3 py-2">
              <dt className="text-[10.5px] uppercase tracking-wide text-faint">Options selected</dt>
              <dd className="tnum mt-0.5 text-[15px] font-semibold text-ink">{evaluation.selectedRows.length} of {evaluation.rows.length}</dd>
            </div>
          </dl>

          <div className="mt-4 rounded-lg border border-line bg-panel3/40 p-3">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">
              <Wallet size={12} /> Highest-NPV combination within budget
            </p>
            {evaluation.bestCombo.ids.length === 0 ? (
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                No option (or combination) fits inside {fmtUsdM(lab.budget, { digits: 1 })}. Raise the budget or reduce an option’s capital cost.
              </p>
            ) : (
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                <span className="font-semibold text-ink">{evaluation.bestComboNames.join(' + ')}</span> — capital {fmtUsdM(evaluation.bestCombo.capital, { digits: 1 })} against the{' '}
                {fmtUsdM(lab.budget, { digits: 1 })} budget, combined modeled NPV <span className="tnum font-semibold text-teal">{fmtUsdM(evaluation.bestCombo.npv, { sign: true, digits: 1 })}</span>. This
                enumerates every subset of the three options and picks the feasible subset with the highest combined NPV.
              </p>
            )}
          </div>
        </SectionCard>

        {/* Recommendation */}
        <SectionCard
          id="lab-recommendation"
          title="Recommendation and budget fit"
          subtitle="Weighted scoring applied to the selected hypothetical options. Weights are prototype inputs, not BP objectives."
          action={<Badge tone="amber">PROTOTYPE WEIGHTING</Badge>}
        >
          {evaluation.selectedRows.length === 0 ? (
            <Callout tone="amber" icon={<Info size={16} />} title="No options selected">
              <p className="text-[12.5px] leading-relaxed">{recommendation.reason}</p>
            </Callout>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-lime/35 bg-lime/[0.06] p-3.5">
                <div className="min-w-0">
                  <p className="kicker text-lime">PREFERRED OPTION (WEIGHTED SCORE)</p>
                  <h3 className="mt-1 text-[17px] font-semibold text-ink">{preferredRow?.name ?? '—'}</h3>
                  <p className="mt-1 max-w-xl text-[12.5px] leading-relaxed text-muted">{recommendation.reason}</p>
                </div>
                <div className="shrink-0 rounded-lg bg-panel px-3 py-2 text-right">
                  <p className="text-[10px] uppercase tracking-wide text-faint">Overall score</p>
                  <p className="tnum text-[20px] font-semibold text-lime">{preferredRow ? fmtNum(preferredRow.score, 1) : '—'}</p>
                  <p className="text-[10px] text-faint">out of 100</p>
                </div>
              </div>

              {preferredEval ? (
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <p className="text-[10px] uppercase tracking-wide text-faint">Capital · fits budget?</p>
                    <p className="tnum mt-0.5 text-[13px] font-semibold text-ink">
                      {fmtUsdM(preferredEval.result.capitalRequirement, { digits: 1 })}{' '}
                      <span className={preferredEval.result.capitalRequirement <= lab.budget ? 'text-teal' : 'text-rose'}>
                        {preferredEval.result.capitalRequirement <= lab.budget ? '✓' : '✕'}
                      </span>
                    </p>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <p className="text-[10px] uppercase tracking-wide text-faint">Modeled NPV</p>
                    <p className="tnum mt-0.5 text-[13px] font-semibold text-ink">{fmtUsdM(preferredEval.result.npv, { sign: true, digits: 1 })}</p>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <p className="text-[10px] uppercase tracking-wide text-faint">Lifetime emissions</p>
                    <p className="tnum mt-0.5 text-[13px] font-semibold text-ink">{fmtEmissions(preferredEval.result.lifetimeEmissions, 1)}</p>
                  </div>
                  <div className="rounded-lg bg-panel3/60 px-2.5 py-2">
                    <p className="text-[10px] uppercase tracking-wide text-faint">NPV per USD 1m</p>
                    <p className="tnum mt-0.5 text-[13px] font-semibold text-ink">{preferredEval.npvPerMillion === null ? '—' : `$${fmtNum(preferredEval.npvPerMillion, 2)}`}</p>
                  </div>
                </div>
              ) : null}

              {/* Score bars */}
              <div className="mt-3 space-y-2">
                {recommendation.comparison.rows.map((row) => (
                  <div key={row.scenarioId} className="rounded-lg border border-line bg-panel3/40 px-3 py-2">
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="flex items-center gap-1.5 font-medium text-ink">
                        <span className="tnum text-faint">#{row.rank}</span> {row.name}
                        {row.isBestOverall ? <Badge tone="lime">PREFERRED</Badge> : null}
                      </span>
                      <span className="tnum font-semibold text-ink">{fmtNum(row.score, 1)}</span>
                    </div>
                    <div className="mt-1.5">
                      <Meter value={row.score / 100} tone={row.isBestOverall ? 'lime' : 'sky'} height={5} label={`${row.name} score`} />
                    </div>
                  </div>
                ))}
                {recommendation.comparison.tied ? (
                  <p className="text-[11.5px] text-amber">Top scores are tied — treat the preferred option as indicative only and review the underlying metrics.</p>
                ) : null}
              </div>

              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Supporting metrics</p>
                  <dl className="mt-1.5 space-y-1">
                    {recommendation.supportingMetrics.map((m, i) => (
                      <div key={i} className="flex items-baseline justify-between gap-2 text-[12px]">
                        <dt className="text-muted">{m.label}</dt>
                        <dd className="tnum text-right font-medium text-ink">{m.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">What could reverse this recommendation</p>
                  <ul className="mt-1.5 space-y-1">
                    {recommendation.conditions.map((c, i) => (
                      <li key={i} className="flex items-start gap-1.5 text-[12px] leading-snug text-muted">
                        <AlertTriangle size={11} className="mt-[3px] shrink-0 text-amber" />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}

          {/* Priority weights */}
          <div className="mt-4 border-t border-line pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                <Target size={13} className="text-lime" /> Priority weighting
                <InfoTip content="Weights shape a normalised 0–100 score. They are adjustable prototype inputs and do not represent BP's stated objectives." wide />
              </p>
              {customWeights ? (
                <button type="button" onClick={() => chooseMode(lab.priorityMode)} className="inline-flex items-center gap-1 text-[11px] font-medium text-sky hover:underline">
                  <RotateCcw size={11} /> Reset to “{PRIORITY_PRESETS[lab.priorityMode].label}”
                </button>
              ) : null}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Priority preset">
              {(Object.keys(PRIORITY_PRESETS) as PriorityMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => chooseMode(m)}
                  aria-pressed={lab.priorityMode === m && !customWeights}
                  title={PRIORITY_PRESETS[m].description}
                  className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${lab.priorityMode === m && !customWeights ? 'border-lime/60 bg-lime/10 text-lime' : 'border-line text-muted hover:border-linestrong hover:text-ink'}`}
                >
                  {PRIORITY_PRESETS[m].label}
                </button>
              ))}
            </div>
            <div className="mt-3 space-y-2.5">
              {WEIGHT_FIELDS.map((f) => (
                <div key={f.key}>
                  <div className="flex items-baseline justify-between text-[11.5px]">
                    <label htmlFor={`lab-w-${f.key}`} className="font-medium text-ink">
                      {f.label} <span className="font-normal text-faint">· {f.hint}</span>
                    </label>
                    <span className="tnum text-muted">
                      {fmtNum(Math.max(0, lab.priorityWeights[f.key]), 0)} <span className="text-faint">→ {wTotal > 0 ? fmtNum(normWeights[f.key] * 100, 0) : 0}%</span>
                    </span>
                  </div>
                  <input
                    id={`lab-w-${f.key}`}
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.max(0, lab.priorityWeights[f.key])}
                    onChange={(e) => setWeight(f.key, Number(e.target.value))}
                    className="mt-1 w-full accent-[var(--c-lime)]"
                  />
                </div>
              ))}
            </div>
            {customWeights ? (
              <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-snug text-amber">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" /> Custom weights differ from the “{PRIORITY_PRESETS[lab.priorityMode].label}” preset. Slider values are normalised to 100% before scoring.
              </p>
            ) : null}
          </div>

          <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-snug text-faint">
            <Calculator size={12} className="mt-0.5 shrink-0" />
            Modeled output only. A preferred option in this lab is not a BP investment decision, an approval, or a commitment of capital.
          </p>
        </SectionCard>
      </div>

      {/* Editable assumptions */}
      <SectionCard
        title="Option assumptions"
        subtitle="Every assumption is editable. Percentages are entered as whole numbers (10 = 10%). Invalid entries are rejected and revert to the last valid value on blur."
        action={<Badge tone="muted">LIVE RECALCULATION</Badge>}
      >
        <div className="grid gap-4 xl:grid-cols-3">
          {lab.options.map((o) => {
            const unit = o.assumptions.volumeUnit;
            const defs = fieldDefs(unit);
            const row = evaluation.rows.find((r) => r.option.id === o.id);
            return (
              <div key={o.id} className="min-w-0 rounded-xl border border-line bg-panel3/30 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold text-ink">{o.shortName}</h3>
                    <p className="text-[10.5px] text-faint">Volume unit: {unit} · price in USD/{PRICE_UNIT[unit]}</p>
                  </div>
                  {row ? (
                    <Badge tone={row.included ? 'lime' : 'muted'}>{row.included ? 'INCLUDED' : 'EXCLUDED'}</Badge>
                  ) : null}
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-x-2.5 gap-y-2">
                  {defs.map((def) => {
                    const key = `${o.id}.${def.key}`;
                    const raw = drafts[key] ?? String(displayValue(o.assumptions, def));
                    const parsed = parseField(def, raw);
                    const invalid = parsed === null;
                    const inputId = `lab-${o.id}-${def.key}`;
                    return (
                      <div key={def.key} className="min-w-0">
                        <label htmlFor={inputId} className="block truncate text-[10.5px] font-medium text-muted" title={def.label}>
                          {def.label}
                        </label>
                        <div className="mt-0.5 flex items-center gap-1">
                          <input
                            id={inputId}
                            type="number"
                            inputMode="decimal"
                            step={def.step ?? (def.integer ? 1 : def.pct ? 0.1 : 1)}
                            value={raw}
                            onChange={(e) => {
                              const v = e.target.value;
                              setDrafts((p) => ({ ...p, [key]: v }));
                              const p2 = parseField(def, v);
                              if (p2 !== null) updateOptionAssumption(o.id, def.key, p2);
                            }}
                            onBlur={() => setDrafts((p) => { const n = { ...p }; delete n[key]; return n; })}
                            className={`input tnum h-8 w-full min-w-0 !px-2 !py-0 text-[12px] ${invalid ? '!border-rose' : ''}`}
                            aria-invalid={invalid}
                            aria-describedby={invalid ? `${inputId}-err` : undefined}
                            title={def.hint ?? def.label}
                          />
                          <span className="w-[58px] shrink-0 truncate text-[10px] text-faint" title={def.unit}>
                            {def.unit}
                          </span>
                        </div>
                        {invalid ? (
                          <p id={`${inputId}-err`} className="mt-0.5 text-[10px] text-rose">
                            Must be {def.integer ? 'a whole number' : 'a number'} between {def.min} and {def.max}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2.5 text-[10.5px] leading-snug text-faint">
                  Recalculated capital {fmtUsdM(row?.result.capitalRequirement ?? 0, { digits: 1 })} · NPV {fmtUsdM(row?.result.npv ?? 0, { sign: true, digits: 1 })} · emissions intensity{' '}
                  {fmtIntensity(row?.result.lifetimeEmissionsIntensity ?? null, PRICE_UNIT[unit])}
                </p>
              </div>
            );
          })}
        </div>
      </SectionCard>

      {/* Sensitivity */}
      <SectionCard
        title="Sensitivity per option"
        subtitle="Each key assumption is moved ±20% on its own while everything else stays at the current input. Swing is the difference between the highest and lowest NPV in that range."
        action={<Badge tone="sky">MODEL SENSITIVITY</Badge>}
      >
        <div className="grid gap-3 xl:grid-cols-3">
          {evaluation.rows.map((row) => (
            <SensitivityCard key={row.option.id} row={row} />
          ))}
        </div>
        <p className="mt-3 text-[11px] leading-snug text-faint">
          One-at-a-time sensitivity. It does not capture correlations between inputs; the Monte Carlo and stress tests in Scenario Lab illustrate combined uncertainty for portfolio scenarios.
        </p>
      </SectionCard>

      {/* Public context */}
      <SectionCard
        title="Public context frame"
        subtitle="BP’s public disclosures are shown only to frame scale. They are not inputs to the hypothetical options and no BP capital is implied to be available."
        action={<Badge tone="sky">PUBLIC DISCLOSURE · CONTEXT ONLY</Badge>}
      >
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="rounded-xl border border-line bg-panel3/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Group capital expenditure frame · 2027–2030</p>
            <p className="tnum mt-1 text-[20px] font-semibold text-ink">{factValueText(capexFrame)}</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              {capexFrame?.metricName ?? '2027–2030 capital expenditure frame'} — published by BP. This is a whole-group range per year, not a discretionary budget.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {capexFrame ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-teal hover:underline"
                  onClick={() => openEvidence({ sourceId: capexFrame.sourceId, section: capexFrame.metricName, period: capexFrame.periodLabel })}
                >
                  <ShieldCheck size={12} /> View evidence
                </button>
              ) : null}
              {capexFrame && capexFrameProv ? <Badge tone={PROVENANCE_META[capexFrameProv].tone}>{PROVENANCE_META[capexFrameProv].short}</Badge> : null}
            </div>
          </div>
          <div className="rounded-xl border border-line bg-panel3/40 p-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">How public plan assumptions are used</p>
            <ul className="mt-1.5 space-y-1.5 text-[12px] leading-relaxed text-muted">
              <li>
                Options A and B start from BP’s published plan assumptions of <span className="tnum font-medium text-ink">USD 70/boe Brent</span> and{' '}
                <span className="tnum font-medium text-ink">USD 15/bbl refining indicator margin</span> (2025 real terms). These are planning assumptions, not spot prices.
              </li>
              <li>
                Option C’s <span className="tnum font-medium text-ink">USD 105/MWh</span> spread is invented for this prototype and is not a market observation.
              </li>
              {brentSensitivity?.sensitivityPerUnit ? (
                <li>
                  BP’s published 2026 rule of thumb: a <span className="tnum font-medium text-ink">USD {brentSensitivity.sensitivityPerUnit}m</span> change in 2026 earnings per{' '}
                  <span className="tnum font-medium text-ink">USD 1/bbl</span> change in Brent. It applies to 2026 earnings only — it is not a valuation sensitivity, it is not an input here, and it is not added to or extrapolated across the 15-year hypothetical options.
                </li>
              ) : null}
              <li>{evaluation.groupFrameComparison}</li>
            </ul>
            <div className="mt-2 flex flex-wrap gap-2">
              <Link to="/market" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-sky hover:underline">
                Market Intelligence →
              </Link>
              <Link to="/strategy" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-sky hover:underline">
                Strategy Intelligence →
              </Link>
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

function SensitivityCard({ row }: { row: BpLabRow }) {
  const sorted = [...row.sensitivity].sort((a, b) => b.swing - a.swing);
  const maxSwing = Math.max(1, ...row.sensitivity.map((s) => Math.abs(s.swing)));
  return (
    <div className="min-w-0 rounded-xl border border-line bg-panel3/30 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[13px] font-semibold text-ink">{row.option.shortName}</h3>
          <p className="text-[10.5px] text-faint">Base NPV {fmtUsdM(row.result.npv, { sign: true, digits: 1 })}</p>
        </div>
        {!row.included ? <Badge tone="muted">NOT SELECTED</Badge> : null}
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="table-base text-[11.5px]">
          <thead>
            <tr>
              <th scope="col">Input</th>
              <th scope="col" className="text-right">−20%</th>
              <th scope="col" className="text-right">+20%</th>
              <th scope="col" className="text-right">Swing</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((s) => (
              <tr key={s.inputKey}>
                <td>
                  <span className="block font-medium text-ink">{s.input}</span>
                  <span className="mt-0.5 block h-1 w-full max-w-[110px] overflow-hidden rounded-full bg-line">
                    <span className="block h-full rounded-full bg-sky/70" style={{ width: `${Math.max(4, (Math.abs(s.swing) / maxSwing) * 100)}%` }} />
                  </span>
                </td>
                <td className="tnum text-right">{fmtUsdM(s.npvAtMinus20, { digits: 0 })}</td>
                <td className="tnum text-right">{fmtUsdM(s.npvAtPlus20, { digits: 0 })}</td>
                <td className="tnum text-right font-medium text-ink">{fmtSignedNum(s.swing, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
