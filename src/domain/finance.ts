// Deterministic, testable year-by-year financial engine.
// Centralizing every calculation here guarantees that Command Center, Scenario Lab,
// Decision Studio, Emissions and Reports can never disagree.

import type {
  ScenarioAssumptions,
  ScenarioResult,
  ScenarioYear,
  SensitivityRow,
  StressTestResult,
  UncertaintySummary,
  VolumeUnit,
} from '@/types/models';

export const CALCULATION_VERSION = 'edi-fin-1.0.0';

export const OMITTED_FACTORS: string[] = [
  'Corporate income tax, royalties and fiscal regimes',
  'Debt financing structure, interest and refinancing',
  'Government grants, subsidies and tax credits',
  'Working capital and construction financing costs (interest during construction)',
  'Decommissioning, residual value and asset disposal',
  'Foreign exchange and inflation indexation of energy prices (prices are flat in real terms)',
  'Merchant price curves, dispatch optimization and curtailment',
];

export function unitToMillions(unit: VolumeUnit): number {
  // price is quoted per volume unit; convert volume x price into USD millions
  if (unit === 'MWh') return 1e-6;
  return 1; // MMboe x USD/boe and MMbbl x USD/bbl are already USD millions
}

export function priceUnitFor(unit: VolumeUnit): string {
  if (unit === 'MWh') return 'USD/MWh';
  if (unit === 'MMboe') return 'USD/boe';
  return 'USD/bbl';
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function clampAssumptions(input: ScenarioAssumptions): ScenarioAssumptions {
  const years = Math.max(1, Math.min(60, Math.round(num(input.analysisYears, 20))));
  const delay = Math.max(0, Math.min(years, Math.round(num(input.constructionDelay, 0))));
  const discountRate = Math.max(-0.99, Math.min(1, num(input.discountRate, 0.08)));
  const opexInflation = Math.max(-0.5, Math.min(0.5, num(input.opexInflation, 0)));
  const demandGrowth = Math.max(-0.95, Math.min(0.5, num(input.demandGrowth, 0)));
  const degradation = Math.max(-0.5, Math.min(1, num(input.outputDegradation, 0)));
  return {
    ...input,
    startYear: Math.round(num(input.startYear, 2027)),
    analysisYears: years,
    discountRate,
    initialCapex: Math.max(0, num(input.initialCapex, 0)),
    annualOpex: Math.max(0, num(input.annualOpex, 0)),
    opexInflation,
    energyPrice: Math.max(0, num(input.energyPrice, 0)),
    annualOutput: Math.max(0, num(input.annualOutput, 0)),
    demandGrowth,
    outputDegradation: degradation,
    carbonPrice: Math.max(0, num(input.carbonPrice, 0)),
    emissionsIntensity: Math.max(0, num(input.emissionsIntensity, 0)),
    constructionDelay: delay,
    capexAdjustment: Math.max(-1, num(input.capexAdjustment, 0)),
  };
}

export interface RunOptions {
  /** false for asset types where a levelized cost is not meaningful (storage, charging, infrastructure) */
  levelizedCostEligible?: boolean;
}

export function runScenario(scenarioId: string, raw: ScenarioAssumptions, opts: RunOptions = {}): ScenarioResult {
  const a = clampAssumptions(raw);
  const N = a.analysisYears;
  const delay = a.constructionDelay;
  const capital = a.initialCapex * (1 + a.capexAdjustment);
  const priceScale = unitToMillions(a.volumeUnit);
  const df = (t: number) => 1 / Math.pow(1 + a.discountRate, t);

  const years: ScenarioYear[] = [];
  let cumulative = 0;
  let cumulativeDiscounted = 0;
  let lifetimeOutput = 0;
  let lifetimeEmissions = 0;
  let discountedOutput = 0;
  let discountedOpex = 0;
  let totalDiscountedOperating = 0;

  // Year 0: initial investment only.
  cumulative = -capital;
  cumulativeDiscounted = -capital;
  years.push({
    yearIndex: 0,
    calendarYear: a.startYear,
    operatingYear: null,
    output: 0,
    revenue: 0,
    opex: 0,
    carbonCost: 0,
    netCashFlow: -capital,
    discountedCashFlow: -capital,
    cumulativeCashFlow: cumulative,
    cumulativeDiscountedCashFlow: cumulativeDiscounted,
    emissions: 0,
  });

  let paybackPeriodYears: number | null = capital <= 0 ? 0 : null;
  let paybackYear: number | null = capital <= 0 ? a.startYear : null;

  for (let t = 1; t <= N; t++) {
    const calendarYear = a.startYear + t;
    if (t <= delay) {
      // Construction / delay year: capital was committed at year 0, no revenue or opex yet.
      years.push({
        yearIndex: t,
        calendarYear,
        operatingYear: null,
        output: 0,
        revenue: 0,
        opex: 0,
        carbonCost: 0,
        netCashFlow: 0,
        discountedCashFlow: 0,
        cumulativeCashFlow: cumulative,
        cumulativeDiscountedCashFlow: cumulativeDiscounted,
        emissions: 0,
      });
      continue;
    }
    const k = t - delay; // 1-based operating year
    const volumeFactor = Math.pow(1 + a.demandGrowth, k - 1) * Math.pow(1 - a.outputDegradation, k - 1);
    const output = Math.max(0, a.annualOutput * volumeFactor);
    const revenue = output * a.energyPrice * priceScale;
    const opex = a.annualOpex * Math.pow(1 + a.opexInflation, k - 1);
    const emissions = output * a.emissionsIntensity;
    const carbonCost = (emissions * a.carbonPrice) / 1e6;
    const netCashFlow = revenue - opex - carbonCost;
    const discountFactor = df(t);
    const discountedCashFlow = netCashFlow * discountFactor;

    const prevCumulative = cumulative;
    cumulative += netCashFlow;
    cumulativeDiscounted += discountedCashFlow;
    if (paybackPeriodYears === null && prevCumulative < 0 && cumulative >= 0) {
      paybackPeriodYears = t;
      paybackYear = calendarYear;
    }

    lifetimeOutput += output;
    lifetimeEmissions += emissions;
    discountedOutput += output * discountFactor;
    discountedOpex += opex * discountFactor;
    totalDiscountedOperating += discountedCashFlow;

    years.push({
      yearIndex: t,
      calendarYear,
      operatingYear: k,
      output,
      revenue,
      opex,
      carbonCost,
      netCashFlow,
      discountedCashFlow,
      cumulativeCashFlow: cumulative,
      cumulativeDiscountedCashFlow: cumulativeDiscounted,
      emissions,
    });
  }

  const npv = cumulativeDiscounted;
  const lcoeEligible = opts.levelizedCostEligible !== false;
  const levelizedCost =
    lcoeEligible && discountedOutput > 0 ? (capital + discountedOpex) / discountedOutput : null;

  return {
    scenarioId,
    years,
    annualCashFlows: years.map((y) => y.netCashFlow),
    discountedCashFlows: years.map((y) => y.discountedCashFlow),
    cumulativeCashFlows: years.map((y) => y.cumulativeCashFlow),
    npv,
    totalDiscountedCashFlow: totalDiscountedOperating,
    paybackYear,
    paybackPeriodYears,
    lifetimeOutput,
    lifetimeEmissions,
    levelizedCost,
    capitalRequirement: capital,
    capitalEfficiency: capital > 0 ? npv / capital : null,
    lifetimeEmissionsIntensity: lifetimeOutput > 0 ? lifetimeEmissions / lifetimeOutput : null,
    firstRevenueYear: delay < N ? a.startYear + delay + 1 : null,
    calculationVersion: CALCULATION_VERSION,
  };
}

// ---------------------------------------------------------------------------
// Sensitivity: one input at a time, +/-10% and +/-20% relative to base
// ---------------------------------------------------------------------------

interface SensitivityDef {
  key: string;
  label: string;
  unit: string;
  field: keyof ScenarioAssumptions;
  note?: string;
}

const SENSITIVITY_DEFS: SensitivityDef[] = [
  { key: 'energyPrice', label: 'Energy price', unit: 'price', field: 'energyPrice' },
  { key: 'initialCapex', label: 'Capital expenditure', unit: 'capex', field: 'initialCapex' },
  { key: 'annualOpex', label: 'Operating expenditure', unit: 'opex', field: 'annualOpex' },
  { key: 'annualOutput', label: 'Annual output', unit: 'output', field: 'annualOutput' },
  {
    key: 'discountRate',
    label: 'Discount rate',
    unit: 'rate',
    field: 'discountRate',
    note: 'Relative change applied to the rate itself: a +20% move on 8.0% equals 9.6% (+1.6 percentage points). The rate is floored at 0%.',
  },
  { key: 'carbonPrice', label: 'Carbon price', unit: 'carbon', field: 'carbonPrice' },
];

export function sensitivityFactorLabel(pct: number): string {
  if (pct === 0) return 'Base';
  return `${pct > 0 ? '+' : '−'}${Math.abs(Math.round(pct * 100))}%`;
}

export function computeSensitivity(scenarioId: string, raw: ScenarioAssumptions, opts: RunOptions = {}): SensitivityRow[] {
  const a = clampAssumptions(raw);
  const base = runScenario(scenarioId, a, opts);
  const rows: SensitivityRow[] = [];
  for (const def of SENSITIVITY_DEFS) {
    const baseValue = a[def.field] as number;
    const npvAt = (pct: number) => {
      const changed = { ...a, [def.field]: baseValue * (1 + pct) } as ScenarioAssumptions;
      if (def.key === 'discountRate') changed.discountRate = Math.max(0, baseValue * (1 + pct));
      return runScenario(scenarioId, changed, opts).npv;
    };
    const m20 = npvAt(-0.2);
    const m10 = npvAt(-0.1);
    const p10 = npvAt(0.1);
    const p20 = npvAt(0.2);
    const all = [m20, m10, base.npv, p10, p20];
    const low = Math.min(...all);
    const high = Math.max(...all);
    const noteParts: string[] = [];
    if (def.note) noteParts.push(def.note);
    if (def.key === 'carbonPrice' && baseValue === 0) {
      noteParts.push('Base carbon price is USD 0/tCO2e, so relative changes have no modeled effect. Enter a non-zero carbon price to test it.');
    }
    rows.push({
      input: def.label,
      inputKey: def.key,
      baseValue,
      unit: def.unit,
      low,
      high,
      npvAtMinus20: m20,
      npvAtMinus10: m10,
      npvAtPlus10: p10,
      npvAtPlus20: p20,
      swing: high - low,
      note: noteParts.length ? noteParts.join(' ') : undefined,
    });
  }
  return rows.sort((x, y) => Math.abs(y.swing) - Math.abs(x.swing));
}

// ---------------------------------------------------------------------------
// Stress tests (illustrative, not probability forecasts)
// ---------------------------------------------------------------------------

export const STRESS_TEST_NOTE =
  'These are illustrative stress tests. They apply deterministic shocks to one assumption at a time and are not probability forecasts.';

export function runStressTests(scenarioId: string, raw: ScenarioAssumptions, opts: RunOptions = {}): StressTestResult[] {
  const a = clampAssumptions(raw);
  const base = runScenario(scenarioId, a, opts);
  const defs: Array<{ id: string; name: string; description: string; apply: (x: ScenarioAssumptions) => ScenarioAssumptions }> = [
    {
      id: 'price-decline',
      name: 'Energy price decline',
      description: 'Energy price falls 30% for the full horizon',
      apply: (x) => ({ ...x, energyPrice: x.energyPrice * 0.7 }),
    },
    {
      id: 'capex-increase',
      name: 'Capital cost increase',
      description: 'Capital expenditure overruns by 25% at year 0',
      apply: (x) => ({ ...x, capexAdjustment: x.capexAdjustment + 0.25 }),
    },
    {
      id: 'construction-delay',
      name: 'Construction delay',
      description: 'First revenue delayed by 2 additional years',
      apply: (x) => ({ ...x, constructionDelay: Math.min(x.analysisYears, x.constructionDelay + 2) }),
    },
    {
      id: 'lower-output',
      name: 'Lower output',
      description: 'Annual output is 15% below plan in every operating year',
      apply: (x) => ({ ...x, annualOutput: x.annualOutput * 0.85 }),
    },
    {
      id: 'higher-carbon',
      name: 'Higher carbon price',
      description: 'Carbon price rises to USD 150/tCO2e (or stays higher if already above)',
      apply: (x) => ({ ...x, carbonPrice: Math.max(x.carbonPrice, 150) }),
    },
  ];
  return defs.map((d) => {
    const r = runScenario(scenarioId, d.apply(a), opts);
    return {
      id: d.id,
      name: d.name,
      description: d.description,
      npv: r.npv,
      deltaNpv: r.npv - base.npv,
      paybackYear: r.paybackYear,
      lifetimeEmissionsDelta: r.lifetimeEmissions - base.lifetimeEmissions,
      levelizedCost: r.levelizedCost,
    };
  });
}

// ---------------------------------------------------------------------------
// Deterministic Monte Carlo for uncertainty ranges
// ---------------------------------------------------------------------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function triangular(rand: () => number, low: number, mode: number, high: number): number {
  if (high <= low) return mode;
  const u = rand();
  const c = (mode - low) / (high - low);
  if (u < c) return low + Math.sqrt(u * (high - low) * (mode - low));
  return high - Math.sqrt((1 - u) * (high - low) * (high - mode));
}

export function monteCarloNPV(
  scenarioId: string,
  raw: ScenarioAssumptions,
  opts: RunOptions = {},
  iterations = 400,
): UncertaintySummary {
  const a = clampAssumptions(raw);
  const seed = hashSeed(scenarioId || 'scenario');
  const rand = mulberry32(seed);
  const npvs: number[] = [];
  const drivers = ['Energy price −20% / +20%', 'Capital expenditure −10% / +25%', 'Annual output −12% / +12%', 'Discount rate ±1.5 pp', 'Carbon price −30% / +60%'];
  for (let i = 0; i < iterations; i++) {
    const price = triangular(rand, a.energyPrice * 0.8, a.energyPrice, a.energyPrice * 1.2);
    const capex = triangular(rand, a.initialCapex * 0.9, a.initialCapex, a.initialCapex * 1.25);
    const output = triangular(rand, a.annualOutput * 0.88, a.annualOutput, a.annualOutput * 1.12);
    const rate = Math.max(0, triangular(rand, a.discountRate - 0.015, a.discountRate, a.discountRate + 0.015));
    const carbon = triangular(rand, a.carbonPrice * 0.7, a.carbonPrice, a.carbonPrice * 1.6);
    const r = runScenario(scenarioId, { ...a, energyPrice: price, initialCapex: capex, annualOutput: output, discountRate: rate, carbonPrice: carbon }, opts);
    npvs.push(r.npv);
  }
  npvs.sort((x, y) => x - y);
  const q = (p: number) => npvs[Math.min(npvs.length - 1, Math.max(0, Math.floor(p * (npvs.length - 1))))];
  const negatives = npvs.filter((v) => v < 0).length;
  return {
    p10: q(0.1),
    p50: q(0.5),
    p90: q(0.9),
    probabilityNegativeNpv: negatives / iterations,
    iterations,
    drivers,
    seed,
  };
}

/** Formula reference used by the "Calculation methodology" panels and reports. */
export const METHODOLOGY = {
  capital: 'Adjusted capital requirement (year 0) = initialCapex × (1 + capexAdjustment). Capital is spent at year 0 only.',
  timing:
    'Year 0 is the investment year. Revenues and operating costs begin in year 1 + constructionDelay. Delay years carry zero cash flow because capital is already committed at year 0 and the asset is not yet operating. If the delay is at least as long as the horizon there are no operating years and NPV equals −capital.',
  volume:
    'Output in operating year k = annualOutput × (1 + demandGrowth)^(k−1) × (1 − outputDegradation)^(k−1), floored at zero. Demand growth is applied as a volume uplift and is not capped.',
  revenue: 'Revenue (USD m) = output × energyPrice × unit factor, where the factor is 0.000001 for MWh (MWh × USD/MWh ÷ 1,000,000) and 1 for MMboe × USD/boe or MMbbl × USD/bbl. Prices are flat in real terms.',
  opex: 'Operating cost (USD m) in operating year k = annualOpex × (1 + opexInflation)^(k−1).',
  carbon: 'Operational emissions (tCO2e) = output × emissionsIntensity. Carbon cost (USD m) = emissions × carbonPrice ÷ 1,000,000.',
  cashflow: 'Net cash flow = revenue − operating cost − carbon cost. Discounted cash flow = net cash flow ÷ (1 + discountRate)^t, where t is the year index.',
  npv: 'NPV (USD m) = Σ discounted cash flows for t = 1..N − adjusted capital requirement. Total discounted cash flow shown separately is Σ discounted operating cash flows before year-0 capital.',
  payback: 'Payback is the first year index t at which cumulative undiscounted cash flow (starting from −capital at year 0) is zero or positive. Shown as "Not reached" when it does not occur within the horizon.',
  lcoe: 'Levelized cost (USD per MWh) = (adjusted capital + Σ discounted operating costs) ÷ Σ discounted output. Carbon costs are excluded. Only calculated for generation assets (offshore wind, onshore wind, solar, gas generation); storage, charging and infrastructure are throughput or tariff assets where a levelized cost is not meaningful.',
  emissions:
    'Emissions shown are simplified operational estimates only (output × emissions factor × carbon price where applicable). They exclude Scope 3, upstream fuel-cycle, construction and decommissioning emissions and are not audited corporate emissions.',
  sensitivity:
    'Sensitivity varies one input at a time by −20%, −10%, +10% and +20% relative to the base value and recalculates NPV. The discount rate is varied relatively (e.g. 8.0% → 9.6% at +20%) and floored at 0%.',
  uncertainty:
    'Uncertainty ranges use a deterministic Monte Carlo (400 iterations, seeded from the scenario ID) drawing energy price, capital expenditure, annual output, discount rate and carbon price from triangular distributions around the base assumptions. Results are illustrative, not forecasts.',
  omitted: OMITTED_FACTORS,
};
