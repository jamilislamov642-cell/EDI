import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calculator,
  Copy,
  FlaskConical,
  Info,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import {
  makeActivity,
  makeDuplicatedScenario,
  scenarioWarnings,
  validateScenarioDraft,
  type ScenarioDraft,
} from '@/store/factories';
import { Badge, Button, Callout, ConfirmDialog, EmptyState, Field, Tabs } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { CashFlowChart, Tornado } from '@/components/charts';
import {
  CALCULATION_VERSION,
  METHODOLOGY,
  OMITTED_FACTORS,
  STRESS_TEST_NOTE,
  computeSensitivity,
  monteCarloNPV,
  runScenario,
  runStressTests,
} from '@/domain/finance';
import { TEMPLATE_META, isLevelizedCostEligible } from '@/domain/seed';
import {
  fmtEmissions,
  fmtIntensity,
  fmtNum,
  fmtPct,
  fmtPrice,
  fmtSignedNum,
  fmtSignedPct,
  fmtUsdM,
  fmtVolume,
} from '@/domain/format';
import type { Scenario, VolumeUnit } from '@/types/models';

interface FormState {
  name: string;
  description: string;
  startYear: string;
  analysisYears: string;
  constructionDelay: string;
  discountRatePct: string;
  initialCapex: string;
  capexAdjustmentPct: string;
  annualOpex: string;
  opexInflationPct: string;
  annualOutput: string;
  energyPrice: string;
  demandGrowthPct: string;
  outputDegradationPct: string;
  emissionsIntensity: string;
  carbonPrice: string;
}

type NumKey = Exclude<keyof FormState, 'name' | 'description'>;

const NUM_KEYS: NumKey[] = [
  'startYear',
  'analysisYears',
  'constructionDelay',
  'discountRatePct',
  'initialCapex',
  'capexAdjustmentPct',
  'annualOpex',
  'opexInflationPct',
  'annualOutput',
  'energyPrice',
  'demandGrowthPct',
  'outputDegradationPct',
  'emissionsIntensity',
  'carbonPrice',
];

function toForm(s: Scenario): FormState {
  const a = s.assumptions;
  return {
    name: s.name,
    description: s.description,
    startYear: String(a.startYear),
    analysisYears: String(a.analysisYears),
    constructionDelay: String(a.constructionDelay),
    discountRatePct: String(Number((a.discountRate * 100).toFixed(4))),
    initialCapex: String(a.initialCapex),
    capexAdjustmentPct: String(Number((a.capexAdjustment * 100).toFixed(4))),
    annualOpex: String(a.annualOpex),
    opexInflationPct: String(Number((a.opexInflation * 100).toFixed(4))),
    annualOutput: String(a.annualOutput),
    energyPrice: String(a.energyPrice),
    demandGrowthPct: String(Number((a.demandGrowth * 100).toFixed(4))),
    outputDegradationPct: String(Number((a.outputDegradation * 100).toFixed(4))),
    emissionsIntensity: String(a.emissionsIntensity),
    carbonPrice: String(a.carbonPrice),
  };
}

const n = (s: string): number => (s.trim() === '' ? NaN : Number(s));

function toDraft(f: FormState, volumeUnit: VolumeUnit): ScenarioDraft {
  return {
    name: f.name,
    description: f.description,
    assumptions: {
      startYear: n(f.startYear),
      analysisYears: n(f.analysisYears),
      constructionDelay: n(f.constructionDelay),
      discountRate: n(f.discountRatePct) / 100,
      initialCapex: n(f.initialCapex),
      capexAdjustment: n(f.capexAdjustmentPct) / 100,
      annualOpex: n(f.annualOpex),
      opexInflation: n(f.opexInflationPct) / 100,
      annualOutput: n(f.annualOutput),
      energyPrice: n(f.energyPrice),
      demandGrowth: n(f.demandGrowthPct) / 100,
      outputDegradation: n(f.outputDegradationPct) / 100,
      emissionsIntensity: n(f.emissionsIntensity),
      carbonPrice: n(f.carbonPrice),
      volumeUnit,
    },
  };
}

function fieldErrors(f: FormState): Partial<Record<keyof FormState, string>> {
  const e: Partial<Record<keyof FormState, string>> = {};
  if (f.name.trim().length < 2) e.name = 'At least 2 characters.';
  const sy = n(f.startYear);
  if (!Number.isInteger(sy) || sy < 2025 || sy > 2045) e.startYear = 'Whole year, 2025–2045.';
  const ay = n(f.analysisYears);
  if (!Number.isInteger(ay) || ay < 1 || ay > 40) e.analysisYears = 'Whole years, 1–40.';
  const cd = n(f.constructionDelay);
  if (!Number.isInteger(cd) || cd < 0 || cd > 10) e.constructionDelay = 'Whole years, 0–10.';
  const dr = n(f.discountRatePct);
  if (!Number.isFinite(dr) || dr < 0 || dr > 40) e.discountRatePct = 'Between 0% and 40%.';
  const capex = n(f.initialCapex);
  if (!Number.isFinite(capex) || capex <= 0) e.initialCapex = 'Must be greater than 0.';
  const adj = n(f.capexAdjustmentPct);
  if (!Number.isFinite(adj) || adj < -50 || adj > 150) e.capexAdjustmentPct = 'Between −50% and +150%.';
  const opex = n(f.annualOpex);
  if (!Number.isFinite(opex) || opex < 0) e.annualOpex = 'Cannot be negative.';
  const infl = n(f.opexInflationPct);
  if (!Number.isFinite(infl) || infl < 0 || infl > 20) e.opexInflationPct = 'Between 0% and 20%.';
  const out = n(f.annualOutput);
  if (!Number.isFinite(out) || out < 0) e.annualOutput = 'Cannot be negative.';
  const price = n(f.energyPrice);
  if (!Number.isFinite(price) || price <= 0) e.energyPrice = 'Must be greater than 0.';
  const dg = n(f.demandGrowthPct);
  if (!Number.isFinite(dg) || dg < -20 || dg > 20) e.demandGrowthPct = 'Between −20% and +20%.';
  const od = n(f.outputDegradationPct);
  if (!Number.isFinite(od) || od < 0 || od > 25) e.outputDegradationPct = 'Between 0% and 25%.';
  const ei = n(f.emissionsIntensity);
  if (!Number.isFinite(ei) || ei < 0 || ei > 2) e.emissionsIntensity = 'Between 0 and 2 tCO2e/MWh.';
  const cp = n(f.carbonPrice);
  if (!Number.isFinite(cp) || cp < 0 || cp > 500) e.carbonPrice = 'Between 0 and 500 USD/tCO2e.';
  return e;
}

interface FieldDef {
  key: NumKey;
  label: string;
  unit: string;
  step?: string;
  hint?: string;
}

const SECTIONS: Array<{ title: string; fields: FieldDef[] }> = [
  {
    title: 'Timing',
    fields: [
      { key: 'startYear', label: 'Start year', unit: 'year', hint: 'Investment year (year 0).' },
      { key: 'analysisYears', label: 'Analysis horizon', unit: 'years', hint: 'Operating years modeled, 1–40.' },
      { key: 'constructionDelay', label: 'Construction delay', unit: 'years', hint: 'First revenue begins in year 1 + delay.' },
    ],
  },
  {
    title: 'Valuation',
    fields: [{ key: 'discountRatePct', label: 'Discount rate', unit: '%', step: '0.1', hint: 'Annual discount rate applied to cash flows.' }],
  },
  {
    title: 'Capital and operating costs',
    fields: [
      { key: 'initialCapex', label: 'Initial capital cost', unit: 'USD m', hint: 'At year 0, before capex adjustment.' },
      { key: 'capexAdjustmentPct', label: 'Capex adjustment', unit: '%', step: '0.5', hint: 'Applied to initial capital: capital = capex × (1 + adjustment).' },
      { key: 'annualOpex', label: 'Annual operating cost', unit: 'USD m / yr', hint: 'Year 1 real terms; grows with opex inflation.' },
      { key: 'opexInflationPct', label: 'Opex inflation', unit: '% / yr', step: '0.1' },
    ],
  },
  {
    title: 'Revenue and output',
    fields: [
      { key: 'annualOutput', label: 'Annual output', unit: 'MWh / yr', hint: 'Output in operating year 1. Set 0 to model an asset that never produces (warning, not error).' },
      { key: 'energyPrice', label: 'Energy price', unit: 'USD / MWh', step: '0.5', hint: 'Flat in real terms across the horizon.' },
      { key: 'demandGrowthPct', label: 'Demand growth', unit: '% / yr', step: '0.1', hint: 'Annual volume growth applied to output.' },
      { key: 'outputDegradationPct', label: 'Output degradation', unit: '% / yr', step: '0.1', hint: 'Annual decline in output.' },
    ],
  },
  {
    title: 'Emissions',
    fields: [
      { key: 'emissionsIntensity', label: 'Emissions intensity', unit: 'tCO2e / MWh', step: '0.01', hint: 'Operational emissions only (0–2).' },
      { key: 'carbonPrice', label: 'Carbon price', unit: 'USD / tCO2e', step: '1', hint: 'Flat in real terms; carbon cost = emissions × price.' },
    ],
  },
];

export default function ScenarioEditor() {
  const { scenarioId } = useParams<{ scenarioId: string }>();
  const { state, dispatch, getMeta, toast } = useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const scenario = state.scenarios.find((s) => s.id === scenarioId);
  const project = scenario ? state.projects.find((p) => p.id === scenario.projectId) : undefined;

  const [form, setForm] = useState<FormState>(() => (scenario ? toForm(scenario) : ({} as FormState)));
  const [touched, setTouched] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // Reset the draft whenever a different scenario is opened.
  useEffect(() => {
    if (scenario) {
      setForm(toForm(scenario));
      setTouched(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario?.id]);

  const tab = searchParams.get('tab') ?? 'outputs';
  function setTab(id: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id === 'outputs') next.delete('tab');
        else next.set('tab', id);
        return next;
      },
      { replace: true },
    );
  }

  const volumeUnit: VolumeUnit = scenario?.assumptions.volumeUnit ?? 'MWh';
  const draft = useMemo(() => (scenario ? toDraft(form, volumeUnit) : null), [form, volumeUnit, scenario]);
  const savedDraft = useMemo(() => (scenario ? toDraft(toForm(scenario), scenario.assumptions.volumeUnit) : null), [scenario]);

  const errors = useMemo(() => fieldErrors(form), [form]);
  const errorKeys = Object.keys(errors).length;
  const allErrors = useMemo(() => (draft ? validateScenarioDraft(draft) : []), [draft]);
  const warnings = useMemo(() => (draft && errorKeys === 0 ? scenarioWarnings(draft) : []), [draft, errorKeys]);
  const dirty = useMemo(() => Boolean(draft && savedDraft && JSON.stringify(draft) !== JSON.stringify(savedDraft)), [draft, savedDraft]);

  const lcoeEligible = isLevelizedCostEligible(project?.assetType ?? 'Solar');
  const live = useMemo(() => {
    if (!scenario || !draft || !project) return null;
    return runScenario(scenario.id, draft.assumptions, { levelizedCostEligible: lcoeEligible });
  }, [scenario, draft, project, lcoeEligible]);

  const sensitivity = useMemo(() => {
    if (tab !== 'sensitivity' || !scenario || !draft || errorKeys > 0) return null;
    const opts = { levelizedCostEligible: lcoeEligible };
    return {
      rows: computeSensitivity(scenario.id, draft.assumptions, opts),
      stress: runStressTests(scenario.id, draft.assumptions, opts),
      mc: monteCarloNPV(scenario.id, draft.assumptions, opts, 400),
    };
  }, [tab, scenario, draft, errorKeys, lcoeEligible]);

  if (!scenario || !draft || !savedDraft || !live) {
    return (
      <div className="card">
        <EmptyState
          icon={<FlaskConical size={20} />}
          title="Scenario not found"
          body={`No scenario exists with ID “${scenarioId ?? ''}”. It may have been deleted or removed by a workspace reset.`}
          action={
            <Link to="/scenario-lab" className="btn btn-primary btn-sm">
              <ArrowLeft size={13} /> Back to Scenario Lab
            </Link>
          }
        />
      </div>
    );
  }

  const readOnly = scenario.isDemoPreset;
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((prev) => ({ ...prev, [key]: value }));
  const show = (key: keyof FormState) => (touched && !readOnly ? errors[key] : undefined);

  function handleSave() {
    if (!scenario || readOnly) return;
    setTouched(true);
    if (errorKeys > 0 || allErrors.length > 0) {
      toast('Fix the highlighted validation errors before saving.', 'error');
      return;
    }
    if (!dirty) {
      toast('No changes to save.', 'info');
      return;
    }
    const meta = getMeta();
    const updated: Scenario = {
      ...scenario,
      name: draft!.name.trim(),
      description: draft!.description.trim() || scenario.description,
      assumptions: draft!.assumptions,
      updatedAt: meta.nowIso,
    };
    const activity = makeActivity(meta, state.activities, {
      type: 'scenario.saved',
      entityType: 'scenario',
      entityId: scenario.id,
      entityLabel: `${project?.name ?? 'Portfolio'} · ${updated.name}`,
      summary: `Saved edits to scenario “${updated.name}” (${scenario.id.toUpperCase()}). NPV ${fmtUsdM(live!.npv)}; linked decision recommendations recalculated.`,
    });
    dispatch({ type: 'scenario/update', scenario: updated, activity });
    setForm(toForm(updated));
    setTouched(false);
    toast(`Saved “${updated.name}”. Decision recommendations were recalculated.`, 'success');
  }

  function handleDiscard() {
    if (!scenario) return;
    setForm(toForm(scenario));
    setTouched(false);
    toast('Discarded unsaved changes.', 'info');
  }

  function handleDuplicate() {
    if (!scenario) return;
    try {
      const meta = getMeta();
      const { scenario: copy, activity } = makeDuplicatedScenario(meta, state.scenarios, state.activities, scenario, state.projects);
      dispatch({ type: 'scenario/create', scenario: copy, activity });
      toast(`Duplicated as “${copy.name}”. You can now edit the copy.`, 'success');
      navigate(`/scenario-lab/${copy.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not duplicate the scenario.', 'error');
    }
  }

  function handleDelete() {
    if (!scenario) return;
    if (scenario.isDemoPreset) {
      setDeleteOpen(false);
      toast('Template presets are protected and cannot be deleted.', 'warning');
      return;
    }
    const meta = getMeta();
    const activity = makeActivity(meta, state.activities, {
      type: 'scenario.deleted',
      entityType: 'scenario',
      entityId: scenario.id,
      entityLabel: `${project?.name ?? 'Portfolio'} · ${scenario.name}`,
      summary: `Deleted user scenario “${scenario.name}” (${scenario.id.toUpperCase()}). Any decision links to it were removed and recommendations recalculated.`,
    });
    dispatch({ type: 'scenario/delete', scenarioId: scenario.id, activity });
    setDeleteOpen(false);
    toast(`Deleted “${scenario.name}”.`, 'success');
    navigate('/scenario-lab');
  }

  const templateLabel = scenario.templateKey ? TEMPLATE_META[scenario.templateKey]?.name ?? scenario.templateKey : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/scenario-lab" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted transition-colors hover:text-ink">
          <ArrowLeft size={14} /> Back to Scenario Lab
        </Link>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" icon={<Copy size={13} />} onClick={handleDuplicate}>
            Duplicate
          </Button>
          {!readOnly ? (
            <>
              <Button size="sm" variant="secondary" icon={<Trash2 size={13} />} onClick={() => setDeleteOpen(true)}>
                Delete
              </Button>
              {dirty ? (
                <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={handleDiscard}>
                  Discard
                </Button>
              ) : null}
              <Button size="sm" variant="primary" icon={<Save size={13} />} onClick={handleSave} disabled={!dirty}>
                Save changes
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {/* Header */}
      <div className="card p-4">
        <p className="kicker flex flex-wrap items-center gap-1.5">
          <FlaskConical size={12} /> <span>{scenario.id.toUpperCase()}</span>
          {templateLabel ? (
            <>
              · <span>{templateLabel} template</span>
            </>
          ) : null}
          <Badge tone={readOnly ? 'sky' : 'lime'}>{readOnly ? 'TEMPLATE PRESET · READ-ONLY' : 'USER SCENARIO · EDITABLE'}</Badge>
          <Badge tone="amber">MODEL OUTPUT</Badge>
          {dirty ? <Badge tone="amber">UNSAVED CHANGES</Badge> : null}
        </p>
        <h2 className="mt-1 text-[22px] font-semibold leading-tight tracking-tight text-ink">{readOnly ? scenario.name : form.name || scenario.name}</h2>
        <p className="mt-1 text-[12.5px] text-muted">
          Project:{' '}
          {project ? (
            <Link to={`/portfolio/${project.id}`} className="font-medium text-teal hover:underline">
              {project.name}
            </Link>
          ) : (
            'Unknown project'
          )}
          {project ? ` · ${project.assetType} · ${project.region}` : ''}
        </p>
        <p className="mt-1.5 max-w-4xl text-[12.5px] leading-relaxed text-ink/80">{readOnly ? scenario.description : form.description || scenario.description}</p>
        {readOnly ? (
          <Callout tone="sky" icon={<Info size={15} />} className="mt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] leading-snug">
              <span>
                This is a protected template preset. Its assumptions are read-only so the seeded baseline stays comparable. Use{' '}
                <span className="font-semibold text-ink">Duplicate</span> to create a fully editable copy, or open Scenario Lab to build a new scenario from any template.
              </span>
              <Button size="sm" variant="secondary" icon={<Copy size={13} />} onClick={handleDuplicate}>
                Duplicate to edit
              </Button>
            </div>
          </Callout>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        {/* Assumptions form */}
        <SectionCard
          id="assumptions-form"
          title={readOnly ? 'Assumptions (read-only preset)' : 'Assumptions'}
          subtitle="Edit any input to recalculate the live results instantly. Validation runs on every change; invalid values are never saved."
          action={
            <Badge tone={errorKeys > 0 && touched ? 'rose' : errorKeys > 0 ? 'amber' : 'teal'}>
              {errorKeys > 0 ? `${errorKeys} invalid` : 'Valid'}
            </Badge>
          }
        >
          <div className="space-y-3">
            <Field label="Scenario name" htmlFor="sf-name" error={show('name')}>
              <input id="sf-name" className="input" value={form.name} onChange={(e) => set('name', e.target.value)} disabled={readOnly} aria-invalid={Boolean(show('name'))} autoComplete="off" />
            </Field>
            <Field label="Description" htmlFor="sf-desc">
              <textarea id="sf-desc" className="input min-h-[60px] resize-y" value={form.description} onChange={(e) => set('description', e.target.value)} disabled={readOnly} maxLength={400} />
            </Field>

            {SECTIONS.map((section) => (
              <fieldset key={section.title} className="rounded-xl border border-line bg-panel2/60 p-3">
                <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{section.title}</legend>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {section.fields.map((f) => {
                    const id = `sf-${f.key}`;
                    const err = show(f.key);
                    return (
                      <Field key={f.key} label={`${f.label} (${f.unit})`} htmlFor={id} error={err} hint={f.hint} className={clsx(section.fields.length === 1 && 'sm:col-span-2')}>
                        <input
                          id={id}
                          type="number"
                          step={f.step ?? '1'}
                          className="input tnum h-8 !py-0 !text-[12.5px] disabled:cursor-not-allowed disabled:opacity-70"
                          value={form[f.key]}
                          onChange={(e) => set(f.key, e.target.value)}
                          disabled={readOnly}
                          aria-invalid={Boolean(err)}
                        />
                      </Field>
                    );
                  })}
                </div>
                {section.title === 'Revenue and output' ? (
                  <p className="mt-2 text-[11px] leading-snug text-faint">Volume unit: MWh (fixed for demonstration portfolio projects; all prices in USD per MWh).</p>
                ) : null}
              </fieldset>
            ))}

            {touched && allErrors.length > 0 ? (
              <div className="rounded-xl border border-[rgba(240,113,120,0.34)] bg-[var(--c-rose-soft)] px-3 py-2 text-[12px] text-rose" role="alert">
                <p className="font-semibold">Fix these before saving:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {allErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {warnings.length > 0 ? (
              <Callout tone="amber" icon={<AlertTriangle size={14} />}>
                <div className="text-[11.5px] leading-snug">
                  <p className="font-semibold text-ink">Warning — the scenario can still be computed and saved</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              </Callout>
            ) : null}
          </div>
        </SectionCard>

        {/* Results */}
        <div className="min-w-0 space-y-4">
          <SectionCard
            title="Live results"
            subtitle={`Recomputed on every change · engine ${live.calculationVersion} · USD millions unless stated`}
            action={<Badge tone={errorKeys > 0 ? 'amber' : 'amber'}>{errorKeys > 0 ? 'PREVIEW · FIX INVALID INPUTS' : 'MODEL ESTIMATE'}</Badge>}
          >
            <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
              <ResultTile label="Net present value" value={fmtUsdM(live.npv)} note={live.npv >= 0 ? 'Value creating at this discount rate' : 'Destroys value at this discount rate'} tone={live.npv >= 0 ? 'teal' : 'amber'} big />
              <ResultTile label="Total discounted operating CF" value={fmtUsdM(live.totalDiscountedCashFlow)} note="Before year-0 capital" />
              <ResultTile label="Capital requirement" value={fmtUsdM(live.capitalRequirement)} note={`Capex ${fmtUsdM(draft.assumptions.initialCapex)} × (1 ${draft.assumptions.capexAdjustment >= 0 ? '+' : '−'} ${Math.abs(draft.assumptions.capexAdjustment * 100).toFixed(1)}%)`} />
              <ResultTile
                label="Payback"
                value={live.paybackPeriodYears === null ? 'Not reached' : `${live.paybackPeriodYears} yrs`}
                note={live.paybackYear === null ? 'Cumulative cash flow stays negative' : `Turns positive in ${live.paybackYear}`}
                tone={live.paybackPeriodYears === null ? 'amber' : undefined}
              />
              <ResultTile
                label="Levelized cost"
                value={live.levelizedCost === null ? 'Not applicable' : fmtPrice(live.levelizedCost, 'MWh')}
                note={lcoeEligible ? 'Capital + discounted opex ÷ discounted output; excludes carbon cost' : `${project?.assetType ?? 'This asset class'}: levelized cost not meaningful`}
              />
              <ResultTile label="Capital efficiency" value={live.capitalEfficiency === null ? 'n/a' : `${live.capitalEfficiency.toFixed(2)}×`} note="NPV per USD of capital" tone={live.capitalEfficiency !== null && live.capitalEfficiency >= 0 ? 'teal' : 'amber'} />
              <ResultTile label="Lifetime output" value={fmtVolume(live.lifetimeOutput, volumeUnit)} note="Sum over operating years" />
              <ResultTile label="Lifetime operational emissions" value={fmtEmissions(live.lifetimeEmissions)} note="Operational only; excludes Scope 3" />
              <ResultTile label="Emissions intensity" value={live.lifetimeEmissionsIntensity === null ? 'n/a' : fmtIntensity(live.lifetimeEmissionsIntensity, volumeUnit)} note="Lifetime tCO2e per unit of output" />
              <ResultTile label="First revenue year" value={live.firstRevenueYear === null ? 'None in horizon' : String(live.firstRevenueYear)} note={`Start ${draft.assumptions.startYear} + ${draft.assumptions.constructionDelay} yr delay + 1`} />
            </div>

            <div className="mt-3 rounded-xl border border-line bg-panel2 p-2.5">
              <p className="kicker mb-1 px-1">Cash flow profile ({draft.assumptions.startYear}–{draft.assumptions.startYear + draft.assumptions.analysisYears})</p>
              <CashFlowChart result={live} height={230} />
            </div>
          </SectionCard>

          <SectionCard className="!p-0">
            <Tabs
              className="px-2"
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'outputs', label: 'Year-by-year output', icon: <Calculator size={14} /> },
                { id: 'sensitivity', label: 'Sensitivity, stress & uncertainty', icon: <AlertTriangle size={14} /> },
                { id: 'methodology', label: 'Methodology', icon: <BookOpen size={14} /> },
              ]}
            />

            {tab === 'outputs' ? (
              <div className="p-4">
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="table-base">
                    <thead>
                      <tr>
                        <th scope="col">Year</th>
                        <th scope="col" className="text-right">Op. yr</th>
                        <th scope="col" className="text-right">Output</th>
                        <th scope="col" className="text-right">Revenue</th>
                        <th scope="col" className="text-right">Opex</th>
                        <th scope="col" className="text-right">Carbon cost</th>
                        <th scope="col" className="text-right">Net cash flow</th>
                        <th scope="col" className="text-right">Discounted CF</th>
                        <th scope="col" className="text-right">Cum. discounted CF</th>
                        <th scope="col" className="text-right">Emissions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {live.years.map((y) => (
                        <tr key={y.yearIndex}>
                          <td className="tnum font-medium text-ink">
                            {y.calendarYear}
                            {y.yearIndex === 0 ? <span className="ml-1.5 text-[10px] font-normal text-faint">year 0</span> : null}
                            {y.yearIndex === 1 && draft.assumptions.constructionDelay > 0 ? <span className="ml-1.5 text-[10px] font-normal text-amber">construction</span> : null}
                          </td>
                          <td className="tnum text-right text-muted">{y.operatingYear ?? '—'}</td>
                          <td className="tnum text-right">{y.output > 0 ? fmtVolume(y.output, volumeUnit) : '—'}</td>
                          <td className="tnum text-right">{y.revenue !== 0 ? fmtUsdM(y.revenue, { digits: 1 }) : '—'}</td>
                          <td className="tnum text-right">{y.opex !== 0 ? fmtUsdM(y.opex, { digits: 1 }) : '—'}</td>
                          <td className="tnum text-right">{y.carbonCost !== 0 ? fmtUsdM(y.carbonCost, { digits: 1 }) : '—'}</td>
                          <td className={clsx('tnum text-right font-medium', y.netCashFlow >= 0 ? 'text-teal' : 'text-amber')}>{fmtUsdM(y.netCashFlow, { sign: true, digits: 1 })}</td>
                          <td className="tnum text-right">{fmtUsdM(y.discountedCashFlow, { sign: true, digits: 1 })}</td>
                          <td className={clsx('tnum text-right font-medium', y.cumulativeDiscountedCashFlow >= 0 ? 'text-teal' : 'text-ink')}>{fmtUsdM(y.cumulativeDiscountedCashFlow, { sign: true, digits: 1 })}</td>
                          <td className="tnum text-right text-muted">{y.emissions > 0 ? fmtEmissions(y.emissions) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[11px] leading-snug text-faint">
                  Revenue, costs and emissions are real-terms model estimates on synthetic assumptions. Construction/delay years carry zero cash flow because capital is committed at year 0.
                </p>
              </div>
            ) : null}

            {tab === 'sensitivity' ? (
              <div id="sensitivity-panel" className="space-y-5 p-4">
                {!sensitivity ? (
                  <Callout tone="amber" icon={<AlertTriangle size={14} />}>
                    <span className="text-[12px]">Fix the invalid assumptions first — sensitivity, stress tests and uncertainty are computed only for a valid scenario.</span>
                  </Callout>
                ) : (
                  <>
                    {/* Sensitivity tornado */}
                    <div>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-[13.5px] font-semibold text-ink">One-at-a-time NPV sensitivity</h4>
                          <p className="text-[11.5px] text-muted">Each input varied −20% / −10% / +10% / +20% relative to base, others held constant. Sorted by NPV swing.</p>
                        </div>
                        <Badge tone="amber">MODEL ESTIMATE</Badge>
                      </div>
                      <Tornado rows={sensitivity.rows} baseNpv={live.npv} />
                      <div className="mt-3 overflow-x-auto rounded-xl border border-line">
                        <table className="table-base">
                          <thead>
                            <tr>
                              <th scope="col">Input</th>
                              <th scope="col" className="text-right">Base value</th>
                              <th scope="col" className="text-right">−20%</th>
                              <th scope="col" className="text-right">−10%</th>
                              <th scope="col" className="text-right">Base NPV</th>
                              <th scope="col" className="text-right">+10%</th>
                              <th scope="col" className="text-right">+20%</th>
                              <th scope="col" className="text-right">Swing</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sensitivity.rows.map((r) => (
                              <tr key={r.inputKey}>
                                <td>
                                  <span className="font-medium text-ink">{r.input}</span>
                                  {r.note ? <span className="mt-0.5 block max-w-[320px] text-[11px] leading-snug text-faint">{r.note}</span> : null}
                                </td>
                                <td className="tnum whitespace-nowrap text-right text-muted">{baseValueText(r.inputKey, r.baseValue)}</td>
                                <td className={clsx('tnum text-right', r.npvAtMinus20 < 0 && 'text-amber')}>{fmtUsdM(r.npvAtMinus20)}</td>
                                <td className={clsx('tnum text-right', r.npvAtMinus10 < 0 && 'text-amber')}>{fmtUsdM(r.npvAtMinus10)}</td>
                                <td className="tnum text-right font-medium text-ink">{fmtUsdM(live.npv)}</td>
                                <td className={clsx('tnum text-right', r.npvAtPlus10 < 0 && 'text-amber')}>{fmtUsdM(r.npvAtPlus10)}</td>
                                <td className={clsx('tnum text-right', r.npvAtPlus20 < 0 && 'text-amber')}>{fmtUsdM(r.npvAtPlus20)}</td>
                                <td className="tnum text-right font-semibold text-ink">{fmtUsdM(r.swing)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Stress tests */}
                    <div>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-[13.5px] font-semibold text-ink">Stress tests</h4>
                          <p className="text-[11.5px] text-muted">{STRESS_TEST_NOTE}</p>
                        </div>
                        <Badge tone="amber">ILLUSTRATIVE SCENARIOS</Badge>
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="table-base">
                          <thead>
                            <tr>
                              <th scope="col">Stress</th>
                              <th scope="col">Shock applied</th>
                              <th scope="col" className="text-right">NPV</th>
                              <th scope="col" className="text-right">Δ NPV vs base</th>
                              <th scope="col" className="text-right">Payback</th>
                              <th scope="col" className="text-right">Δ emissions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sensitivity.stress.map((s) => (
                              <tr key={s.id}>
                                <td className="font-medium text-ink">{s.name}</td>
                                <td className="text-[12px] text-muted">{s.description}</td>
                                <td className={clsx('tnum text-right font-medium', s.npv >= 0 ? 'text-ink' : 'text-amber')}>{fmtUsdM(s.npv)}</td>
                                <td className={clsx('tnum text-right', s.deltaNpv < 0 ? 'text-amber' : 'text-teal')}>{fmtUsdM(s.deltaNpv, { sign: true })}</td>
                                <td className="tnum whitespace-nowrap text-right text-muted">{s.paybackYear === null ? 'Not reached' : s.paybackYear}</td>
                                <td className="tnum text-right text-muted">{s.lifetimeEmissionsDelta === 0 ? '—' : fmtSignedNum(s.lifetimeEmissionsDelta / 1e6, 2, ' Mt')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Monte Carlo */}
                    <div>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-[13.5px] font-semibold text-ink">Uncertainty range (deterministic Monte Carlo)</h4>
                          <p className="text-[11.5px] text-muted">
                            {sensitivity.mc.iterations} iterations · seed {sensitivity.mc.seed} (derived from scenario ID “{scenario.id}”) — the same inputs always produce the same result.
                          </p>
                        </div>
                        <Badge tone="amber">ILLUSTRATIVE · NOT A FORECAST</Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                        <ResultTile label="P10 (pessimistic)" value={fmtUsdM(sensitivity.mc.p10)} note="10th percentile of simulated NPV" tone="amber" />
                        <ResultTile label="P50 (median)" value={fmtUsdM(sensitivity.mc.p50)} note="Median simulated NPV" />
                        <ResultTile label="P90 (optimistic)" value={fmtUsdM(sensitivity.mc.p90)} note="90th percentile of simulated NPV" tone="teal" />
                        <ResultTile label="Probability of negative NPV" value={fmtPct(sensitivity.mc.probabilityNegativeNpv, 1)} note={`${Math.round(sensitivity.mc.probabilityNegativeNpv * sensitivity.mc.iterations)} of ${sensitivity.mc.iterations} iterations`} tone={sensitivity.mc.probabilityNegativeNpv > 0.5 ? 'amber' : undefined} />
                      </div>
                      <div className="mt-3 rounded-xl border border-line bg-panel2 px-3 py-2.5">
                        <p className="kicker mb-1">Sampled drivers (triangular distributions around base)</p>
                        <ul className="flex flex-wrap gap-1.5">
                          {sensitivity.mc.drivers.map((d) => (
                            <li key={d} className="rounded-lg border border-line bg-panel px-2 py-1 text-[11.5px] text-muted">
                              {d}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {tab === 'methodology' ? (
              <div className="space-y-3 p-4">
                <div className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
                  <p className="kicker">Calculation methodology · engine version {CALCULATION_VERSION}</p>
                  <dl className="mt-2 space-y-2">
                    {METHODOLOGY_KEYS.map((k) => (
                      <div key={k} className="text-[12.5px] leading-relaxed">
                        <dt className="font-semibold text-ink">{METHODOLOGY_LABEL[k]}</dt>
                        <dd className="text-muted">{METHODOLOGY[k]}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
                  <p className="kicker mb-1.5">Deliberately omitted from the model</p>
                  <ul className="grid grid-cols-1 gap-1 text-[12px] leading-snug text-muted sm:grid-cols-2">
                    {OMITTED_FACTORS.map((f) => (
                      <li key={f} className="flex items-start gap-1.5">
                        <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-faint" aria-hidden="true" />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="text-[11px] leading-snug text-faint">
                  This scenario and every result on this page are synthetic demonstration outputs from EDI’s deterministic engine. They are not BP guidance, not BP asset economics and
                  not investment advice. Sensitivity, stress and Monte Carlo results describe model behavior under stated assumptions — they say nothing about real-world probabilities.
                </p>
              </div>
            ) : null}
          </SectionCard>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete user scenario"
        tone="danger"
        confirmLabel="Delete scenario"
        body={
          <>
            <p>
              Delete <span className="font-semibold text-ink">“{scenario.name}”</span> ({scenario.id.toUpperCase()})? Any linked decisions will lose the link and their
              recommendations will be recalculated.
            </p>
            <p className="mt-2 text-[12px] text-faint">This cannot be undone.</p>
          </>
        }
      />
    </div>
  );
}

const METHODOLOGY_KEYS: Array<keyof typeof METHODOLOGY> = ['capital', 'timing', 'volume', 'revenue', 'opex', 'carbon', 'cashflow', 'npv', 'payback', 'lcoe', 'emissions', 'sensitivity', 'uncertainty'];

const METHODOLOGY_LABEL: Record<string, string> = {
  capital: 'Capital requirement',
  timing: 'Timing and delay',
  volume: 'Volume',
  revenue: 'Revenue',
  opex: 'Operating cost',
  carbon: 'Emissions and carbon cost',
  cashflow: 'Cash flow and discounting',
  npv: 'Net present value',
  payback: 'Payback',
  lcoe: 'Levelized cost',
  emissions: 'Emissions boundary',
  sensitivity: 'Sensitivity',
  uncertainty: 'Uncertainty',
};

function baseValueText(key: string, value: number): string {
  if (key === 'discountRate') return `${(value * 100).toFixed(1)}%`;
  if (key === 'energyPrice') return fmtPrice(value, 'MWh');
  if (key === 'carbonPrice') return fmtPrice(value, 'tCO2e');
  if (key === 'initialCapex' || key === 'annualOpex') return fmtUsdM(value);
  if (key === 'annualOutput') return fmtVolume(value, 'MWh');
  return fmtNum(value, 2);
}

function ResultTile({ label, value, note, tone, big = false }: { label: string; value: string; note: string; tone?: 'teal' | 'amber'; big?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
      <p className="kicker">{label}</p>
      <p className={clsx('tnum mt-0.5 font-semibold leading-tight', big ? 'text-[21px]' : 'text-[17px]', tone === 'teal' ? 'text-teal' : tone === 'amber' ? 'text-amber' : 'text-ink')}>{value}</p>
      <p className="mt-0.5 text-[11px] leading-snug text-muted">{note}</p>
    </div>
  );
}
