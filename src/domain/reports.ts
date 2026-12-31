// Report document builders. Reports combine three clearly separated evidence classes:
// verified public BP disclosures, published strategy targets, and explicitly labeled
// synthetic demonstration data / model output. The builders never mix them in one metric.

import type { AppState } from '@/store/types';
import type { AssetType, Decision, FactRecord, PersonaId, Project, Scenario, ScenarioAssumptions, VolumeUnit } from '@/types/models';
import { PROVENANCE_META } from '@/types/models';
import { findFact } from '@/domain/bpFacts';
import { factValueText } from '@/domain/factFormat';
import { BP_LAB_DISCLAIMER, bpLabSummaryLine, evaluateBpLab } from '@/domain/bpLab';
import { CALCULATION_VERSION, METHODOLOGY, OMITTED_FACTORS } from '@/domain/finance';
import { PRIORITY_PRESETS, buildRecommendation, describeReversalConditions, normalizeWeights } from '@/domain/scoring';
import { allocationByAssetType, allocationByRegion, computePortfolioMetrics, isCommitted, priorityDecisions, projectBaseResultCached, summarizeEmissions } from '@/domain/portfolio';
import { isLevelizedCostEligible, resultForScenario } from '@/domain/seed';
import {
  decisionCsv,
  emissionsCsv,
  factsCsv,
  portfolioCsv,
  scenariosCsv,
} from '@/domain/export';
import {
  fmtDate,
  fmtDateTime,
  fmtEmissions,
  fmtIntensity,
  fmtMWh,
  fmtNum,
  fmtSignedNum,
  fmtUsdM,
} from '@/domain/format';

export type ReportType =
  | 'executive-brief'
  | 'portfolio-summary'
  | 'project-brief'
  | 'scenario-comparison'
  | 'emissions-assessment'
  | 'decision-review';

export interface ReportTypeDef {
  type: ReportType;
  name: string;
  shortName: string;
  description: string;
  badge: string;
}

export const REPORT_TYPES: ReportTypeDef[] = [
  {
    type: 'executive-brief',
    name: 'BP executive brief',
    shortName: 'Executive brief',
    description: 'Verified public performance, the 15 December 2026 strategy update, the dated hypothetical decision lab and clearly separated demonstration portfolio context.',
    badge: 'PUBLIC FACTS + HYPOTHETICAL CONTEXT',
  },
  {
    type: 'portfolio-summary',
    name: 'Portfolio summary',
    shortName: 'Portfolio summary',
    description: 'The synthetic demonstration portfolio: committed capital, modeled NPV, output, operational emissions, allocation and the full project register.',
    badge: 'DEMO DATA · MODEL OUTPUT',
  },
  {
    type: 'project-brief',
    name: 'Project brief',
    shortName: 'Project brief',
    description: 'One demonstration project: base assumptions, base-case results, milestones, risks, linked scenarios and decision history.',
    badge: 'DEMO DATA · MODEL OUTPUT',
  },
  {
    type: 'scenario-comparison',
    name: 'Scenario comparison',
    shortName: 'Scenario comparison',
    description: 'Two to four scenarios ranked on modeled NPV, lifetime operational emissions and capital efficiency, with weighted scores and reversal conditions.',
    badge: 'MODEL OUTPUT',
  },
  {
    type: 'emissions-assessment',
    name: 'Emissions assessment',
    shortName: 'Emissions assessment',
    description: 'Operational Scope 1 and 2 boundary, BP public disclosures as verified context, and modeled demonstration portfolio emissions.',
    badge: 'OPERATIONAL BOUNDARY',
  },
  {
    type: 'decision-review',
    name: 'Decision review',
    shortName: 'Decision review',
    description: 'A decision record: business question, linked scenarios, recommendation, weighting, review notes and activity history.',
    badge: 'ASSESSMENT RECORD',
  },
];

export interface ReportConfig {
  type: ReportType;
  projectId?: string;
  decisionId?: string;
  scenarioIds?: string[];
  preparedBy: PersonaId;
  generatedAt: string;
}

export interface ReportTable {
  caption?: string;
  headers: string[];
  rows: string[][];
  note?: string;
}

export interface ReportSection {
  id: string;
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  tables?: ReportTable[];
  callout?: { tone: 'amber' | 'sky' | 'teal' | 'lime'; title: string; text: string };
}

export interface ReportKpi {
  label: string;
  value: string;
  note?: string;
  provenance?: string;
}

export interface ReportDoc {
  type: ReportType;
  name: string;
  badge: string;
  reference: string;
  title: string;
  subtitle: string;
  generatedAt: string;
  preparedBy: string;
  preparedByLabel: string;
  notice: string;
  kpis: ReportKpi[];
  sections: ReportSection[];
  sources: Array<{ id: string; name: string; detail: string }>;
  limitations: string[];
  json: Record<string, unknown>;
  csv: { filename: string; content: string };
}

const PERSONA_LABELS: Record<PersonaId, string> = {
  executive: 'Executive',
  analyst: 'Analyst',
  'project-manager': 'Project Manager',
};

export const REPORT_PRODUCT_NOTICE =
  'Independent conceptual prototype using public BP disclosures and explicitly labeled simulations. No BP endorsement or internal-system access.';

const COMMON_LIMITATIONS = [
  'Independent conceptual prototype. It is not a BP system, does not use BP internal data, and carries no BP endorsement.',
  'Verified public facts reflect the sources loaded in the data snapshot; they are not real-time. Always check the original BP publication before relying on a figure.',
  'Demonstration projects, scenarios, decisions and the Financial Decision Lab are synthetic or hypothetical, built only for illustration.',
  'Model outputs depend entirely on the stated assumptions and omit tax, royalties, financing, grants, working capital and decommissioning.',
  'Operational emissions cover Scope 1 and 2 within the operational boundary only. Scope 3, product use and lifecycle intensity are excluded.',
  'Nothing in this report is investment advice, a forecast of BP results, or a real financial commitment.',
];

const ASSUMPTION_ROWS: Array<{ key: keyof ScenarioAssumptions; label: string; kind: 'int' | 'pct' | 'usdm' | 'num' | 'price' | 'intensity' }> = [
  { key: 'startYear', label: 'Start year (year 0)', kind: 'int' },
  { key: 'analysisYears', label: 'Analysis horizon (years)', kind: 'int' },
  { key: 'constructionDelay', label: 'Construction delay (years)', kind: 'int' },
  { key: 'discountRate', label: 'Discount rate', kind: 'pct' },
  { key: 'initialCapex', label: 'Initial capex (USD m)', kind: 'usdm' },
  { key: 'capexAdjustment', label: 'Capex adjustment', kind: 'pct' },
  { key: 'annualOpex', label: 'Annual opex (USD m)', kind: 'usdm' },
  { key: 'opexInflation', label: 'Opex inflation', kind: 'pct' },
  { key: 'energyPrice', label: 'Energy price / margin', kind: 'price' },
  { key: 'annualOutput', label: 'Annual output', kind: 'num' },
  { key: 'demandGrowth', label: 'Volume growth', kind: 'pct' },
  { key: 'outputDegradation', label: 'Output degradation', kind: 'pct' },
  { key: 'carbonPrice', label: 'Carbon price (USD/tCO2e)', kind: 'num' },
  { key: 'emissionsIntensity', label: 'Emissions intensity (tCO2e/unit)', kind: 'intensity' },
];

function fmtAssumption(a: ScenarioAssumptions, def: (typeof ASSUMPTION_ROWS)[number]): string {
  const v = a[def.key];
  if (typeof v !== 'number') return String(v);
  switch (def.kind) {
    case 'int':
      return String(v);
    case 'pct':
      return `${fmtNum(v * 100, 2)}%`;
    case 'usdm':
      return fmtUsdM(v, { digits: 1 });
    case 'price':
      return `$${fmtNum(v, 2)}/${a.volumeUnit === 'MMboe' ? 'boe' : a.volumeUnit === 'MMbbl' ? 'bbl' : 'MWh'}`;
    case 'num':
      return fmtNum(v, 2);
    case 'intensity':
      return `${fmtNum(v, 3)} tCO2e/${a.volumeUnit === 'MMboe' ? 'boe' : a.volumeUnit === 'MMbbl' ? 'bbl' : 'MWh'}`;
    default:
      return String(v);
  }
}

function factDisplay(f: FactRecord | undefined): string {
  if (!f) return '—';
  if (f.originalValue) return f.originalValue;
  if (typeof f.value === 'number') {
    if (f.unit === 'USD million') return fmtUsdM(f.value, { digits: 2 });
    if (f.unit === '%') return `${fmtNum(f.value, Number.isInteger(f.value) ? 0 : 1)}%`;
    return factValueText(f);
  }
  return factValueText(f);
}

function pctChange(cur: FactRecord | undefined, prev: FactRecord | undefined): string {
  if (!cur || !prev || typeof cur.value !== 'number' || typeof prev.value !== 'number' || prev.value === 0) return '—';
  const pct = ((cur.value - prev.value) / Math.abs(prev.value)) * 100;
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(1)}%`;
}

function stampOf(iso: string): string {
  return iso.slice(0, 10);
}

function sourcesFor(state: AppState, ids: Iterable<string>): Array<{ id: string; name: string; detail: string }> {
  const wanted = new Set(ids);
  const out: Array<{ id: string; name: string; detail: string }> = [];
  for (const s of state.sources) {
    if (!wanted.has(s.id)) continue;
    out.push({
      id: s.id,
      name: s.name,
      detail: `${s.type} · last publication ${s.lastPublication} · last successful refresh ${fmtDate(s.lastSuccessfulRefresh)}`,
    });
  }
  return out;
}

function baseDoc(type: ReportType, config: ReportConfig): Pick<ReportDoc, 'type' | 'name' | 'badge' | 'reference' | 'generatedAt' | 'preparedBy' | 'preparedByLabel' | 'notice'> & { def: ReportTypeDef } {
  const def = REPORT_TYPES.find((r) => r.type === type) ?? REPORT_TYPES[0];
  return {
    def,
    type,
    name: def.name,
    badge: def.badge,
    reference: `EDI-RPT-${type.toUpperCase()}-${stampOf(config.generatedAt)}`,
    generatedAt: config.generatedAt,
    preparedBy: config.preparedBy,
    preparedByLabel: PERSONA_LABELS[config.preparedBy] ?? config.preparedBy,
    notice: REPORT_PRODUCT_NOTICE,
  };
}

function finish(
  base: ReturnType<typeof baseDoc>,
  rest: {
    title: string;
    subtitle: string;
    kpis: ReportKpi[];
    sections: ReportSection[];
    sources: Array<{ id: string; name: string; detail: string }>;
    limitations: string[];
    csv: { filename: string; content: string };
    facts?: FactRecord[];
  },
): ReportDoc {
  const json: Record<string, unknown> = {
    report: base.type,
    name: base.name,
    reference: base.reference,
    title: rest.title,
    subtitle: rest.subtitle,
    generatedAt: base.generatedAt,
    preparedBy: base.preparedBy,
    preparedByLabel: base.preparedByLabel,
    notice: base.notice,
    dataClasses: ['verified public BP disclosures', 'published strategy targets', 'synthetic demonstration data', 'model output'],
    kpis: rest.kpis,
    sections: rest.sections,
    sources: rest.sources,
    limitations: rest.limitations,
    calculationVersion: CALCULATION_VERSION,
    ...(rest.facts ? { verifiedFacts: rest.facts.map((f) => ({ id: f.id, metricId: f.metricId, metricName: f.metricName, value: f.value, originalValue: f.originalValue, unit: f.unit, periodLabel: f.periodLabel, factType: f.factType, verification: f.verification, sourceId: f.sourceId, publishedAt: f.publishedAt })) } : {}),
  };
  return {
    type: base.type,
    name: base.name,
    badge: base.badge,
    reference: base.reference,
    title: rest.title,
    subtitle: rest.subtitle,
    generatedAt: base.generatedAt,
    preparedBy: base.preparedBy,
    preparedByLabel: base.preparedByLabel,
    notice: base.notice,
    kpis: rest.kpis,
    sections: rest.sections,
    sources: rest.sources,
    limitations: rest.limitations,
    json,
    csv: rest.csv,
  };
}

// ---------------------------------------------------------------------------
// 1. BP executive brief
// ---------------------------------------------------------------------------

function buildExecutiveBrief(config: ReportConfig, state: AppState): ReportDoc {
  const base = baseDoc('executive-brief', config);
  const byMetric = (id: string) => state.facts.find((f) => f.metricId === id && f.verification === 'verified') ?? state.facts.find((f) => f.metricId === id);

  const urcQ326 = findFact(state.facts, 'underlying_rc_profit', 'Q3 2026');
  const urcQ325 = findFact(state.facts, 'underlying_rc_profit', 'Q3 2025');
  const ocfQ326 = findFact(state.facts, 'operating_cash_flow', 'Q3 2026');
  const ocfQ325 = findFact(state.facts, 'operating_cash_flow', 'Q3 2025');
  const capexQ326 = findFact(state.facts, 'capital_expenditure', 'Q3 2026');
  const capexQ325 = findFact(state.facts, 'capital_expenditure', 'Q3 2025');
  const capex9M26 = findFact(state.facts, 'capital_expenditure', '9M 2026');
  const ndQ326 = findFact(state.facts, 'net_debt', 'Q3 2026');
  const ndQ325 = findFact(state.facts, 'net_debt', 'Q3 2025');
  const prodFY25 = findFact(state.facts, 'oil_gas_production', 'FY 2025');
  const prodFY24 = findFact(state.facts, 'oil_gas_production', 'FY 2024');
  const ocfFY25 = findFact(state.facts, 'operating_cash_flow', 'FY 2025');
  const ocfFY24 = findFact(state.facts, 'operating_cash_flow', 'FY 2024');
  const emFY25 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2025');
  const emFY24 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2024');
  const emFY19 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2019 baseline');
  const redFY25 = findFact(state.facts, 'emissions_reduction_vs_2019', 'FY 2025');
  const roaceFY25 = findFact(state.facts, 'roace', 'FY 2025');
  const targetRoace = byMetric('target_roace_2030');
  const baseRoace = byMetric('baseline_roace_broader_2025');
  const capexFrame = findFact(state.facts, 'guidance_2027_2030_capex_frame', '2027–2030');

  const usedFacts = [urcQ326, urcQ325, ocfQ326, ocfQ325, capexQ326, capexQ325, capex9M26, ndQ326, ndQ325, prodFY25, prodFY24, ocfFY25, ocfFY24, emFY25, emFY24, emFY19, redFY25, roaceFY25, targetRoace, baseRoace, capexFrame].filter((f): f is FactRecord => Boolean(f));

  const targetIds = [
    'target_adjusted_eps_cagr',
    'target_adjusted_fcf_cagr',
    'target_roace_2030',
    'target_adjusted_gearing',
    'target_upstream_production_growth',
    'target_reliability_availability',
    'target_cost_base_2030',
    'target_emissions_reduction_2030',
    'target_irr_hurdle',
    'target_dividend_growth',
    'target_buyback',
  ];
  const targetFacts = targetIds.map((id) => byMetric(id)).filter((f): f is FactRecord => Boolean(f));
  const planPrices = ['plan_price_brent', 'plan_price_henry_hub', 'plan_price_nbp', 'plan_price_rim'].map((id) => byMetric(id)).filter((f): f is FactRecord => Boolean(f));

  // Hypothetical lab — clearly separate from BP facts
  const lab = evaluateBpLab(state.bpLab);
  const labRec = buildRecommendation(
    lab.selectedRows.map((r) => ({ scenarioId: r.option.id, name: r.option.shortName, result: r.result })),
    state.bpLab.priorityWeights,
    state.bpLab.priorityMode,
    config.generatedAt,
    'No hypothetical options are selected.',
  );
  const labPreferred = labRec.comparison.rows.find((r) => r.isBestOverall)?.name ?? '—';

  // Demonstration portfolio
  const pm = computePortfolioMetrics(state.projects);
  const em = summarizeEmissions(state.projects);
  const prio = priorityDecisions(state.decisions, state.scenarios, state.projects);

  const performanceTable: ReportTable = {
    caption: 'Verified public performance — reported figures as published by BP',
    headers: ['Metric', 'Current period', 'Comparison period', 'Change', 'Source'],
    rows: [
      ['Underlying RC profit', factDisplay(urcQ326), factDisplay(urcQ325), pctChange(urcQ326, urcQ325), urcQ326?.sourceId ?? '—'],
      ['Operating cash flow (quarter)', factDisplay(ocfQ326), factDisplay(ocfQ325), pctChange(ocfQ326, ocfQ325), ocfQ326?.sourceId ?? '—'],
      ['Capital expenditure (quarter)', factDisplay(capexQ326), factDisplay(capexQ325), pctChange(capexQ326, capexQ325), capexQ326?.sourceId ?? '—'],
      ['Net debt (period-end balance)', `${factDisplay(ndQ326)} (${ndQ326?.periodLabel ?? '—'})`, `${factDisplay(ndQ325)} (${ndQ325?.periodLabel ?? '—'})`, pctChange(ndQ326, ndQ325), ndQ326?.sourceId ?? '—'],
      ['Operating cash flow (full year)', factDisplay(ocfFY25), factDisplay(ocfFY24), pctChange(ocfFY25, ocfFY24), ocfFY25?.sourceId ?? '—'],
      ['Oil and gas production', factDisplay(prodFY25), factDisplay(prodFY24), pctChange(prodFY25, prodFY24), prodFY25?.sourceId ?? '—'],
      ['Operational Scope 1 & 2 emissions', factDisplay(emFY25), factDisplay(emFY24), pctChange(emFY25, emFY24), emFY25?.sourceId ?? '—'],
      ['ROACE (prior definition, FY 2025)', factDisplay(roaceFY25), 'Not shown — definition changed', 'n/a', roaceFY25?.sourceId ?? '—'],
    ],
    note: 'Net debt is a point-in-time balance and is never summed across periods. Segment figures are not added to a group total. ROACE on the FY 2025 reported definition is not comparable with the broader-definition target from the December 2026 strategy update.',
  };

  const kpis: ReportKpi[] = [
    { label: 'Underlying RC profit · Q3 2026', value: factDisplay(urcQ326), note: `vs ${factDisplay(urcQ325)} in Q3 2025 (${pctChange(urcQ326, urcQ325)})`, provenance: 'Verified public fact' },
    { label: 'Operating cash flow · Q3 2026', value: factDisplay(ocfQ326), note: `vs ${factDisplay(ocfQ325)} in Q3 2025 (${pctChange(ocfQ326, ocfQ325)})`, provenance: 'Verified public fact' },
    { label: 'Net debt · Q3 2026 (period-end)', value: factDisplay(ndQ326), note: `vs ${factDisplay(ndQ325)} at Q3 2025 (${pctChange(ndQ326, ndQ325)})`, provenance: 'Verified public fact' },
    { label: 'Capital expenditure · 9M 2026', value: factDisplay(capex9M26), note: `2027–2030 frame: ${factValueText(capexFrame)}`, provenance: 'Verified public fact / guidance' },
    { label: 'Operational Scope 1 & 2 · FY 2025', value: factDisplay(emFY25), note: `${factDisplay(redFY25)} reduction vs 2019 baseline of ${factDisplay(emFY19)} (published, rounded)`, provenance: 'Verified public fact' },
    { label: 'ROACE target · by 2030 (broader definition)', value: factDisplay(targetRoace), note: `2025 baseline on the broader definition: ${factDisplay(baseRoace)}; FY 2025 reported ROACE on prior definition: ${factDisplay(roaceFY25)}`, provenance: 'Published target · definition changed' },
  ];

  const sections: ReportSection[] = [
    {
      id: 'performance',
      heading: '1. Verified public performance',
      paragraphs: [
        'All figures in this section are reported by BP in its public filings and results announcements, shown with their reporting period and source. They are not EDI forecasts or estimates.',
      ],
      tables: [performanceTable],
    },
    {
      id: 'strategy',
      heading: '2. Strategy priorities and targets — 15 December 2026 update',
      paragraphs: [
        'BP’s published strategy update frames the company as an integrated oil and gas company with the priorities below. Targets are shown as published, with the period stated. EDI does not assess the probability of delivery.',
      ],
      bullets: targetFacts.map((f) => `${f.metricName}: ${f.originalValue ?? factValueText(f)}${f.periodLabel ? ` (${f.periodLabel})` : ''}.`),
      tables: [
        {
          caption: 'Published plan price assumptions (2025 real terms) — planning assumptions, not market prices',
          headers: ['Indicator', 'Plan assumption', 'Unit', 'Period'],
          rows: planPrices.map((f) => [f.metricName, factValueText(f), f.unit, f.periodLabel]),
          note: 'No live market prices are used or fabricated by EDI. BP price assumptions are used only as context and inside the clearly labeled hypothetical lab with user-editable inputs.',
        },
      ],
    },
    {
      id: 'roace',
      heading: '3. ROACE definition change — flagged',
      callout: {
        tone: 'amber',
        title: 'ROACE is reported on two non-comparable definitions',
        text: `FY 2025 ROACE on the prior reported definition was ${factDisplay(roaceFY25)}. Under the broader definition introduced in the 15 December 2026 strategy update (including lease liabilities and goodwill), the 2025 baseline is ${factDisplay(baseRoace)} and the target is ${factDisplay(targetRoace)}. The two definitions must not be compared or chained together.`,
      },
      tables: [
        {
          headers: ['Measure', 'Value', 'Period', 'Basis', 'Source'],
          rows: [
            ['ROACE (prior reported definition)', factDisplay(roaceFY25), roaceFY25?.periodLabel ?? 'FY 2025', 'As reported in the FY 2025 Annual Report; not comparable with the broader-definition target', roaceFY25?.sourceId ?? 'BP_2025_AR'],
            ['ROACE (broader definition) — baseline', factDisplay(baseRoace), baseRoace?.periodLabel ?? 'FY 2025', 'Includes lease liabilities and goodwill', baseRoace?.sourceId ?? 'BP_STRATEGY_2026'],
            ['ROACE (broader definition) — target', factDisplay(targetRoace), targetRoace?.periodLabel ?? 'By 2030', 'Includes lease liabilities and goodwill', targetRoace?.sourceId ?? 'BP_STRATEGY_2026'],
          ],
        },
      ],
    },
    {
      id: 'hypothetical-lab',
      heading: '4. Hypothetical decision context — illustrative, not BP',
      callout: { tone: 'amber', title: 'Illustrative and hypothetical', text: `${BP_LAB_DISCLAIMER} ${bpLabSummaryLine(lab)}` },
      paragraphs: [
        'The three options below are invented for this prototype to demonstrate a capital-allocation workflow. They are not BP projects, budgets, internal forecasts or guidance.',
      ],
      tables: [
        {
          caption: `Hypothetical options evaluated at ${fmtDateTime(config.generatedAt)}`,
          headers: ['Option', 'Included', 'Capital requirement', 'Modeled NPV', 'Lifetime operational emissions', 'NPV per USD 1m'],
          rows: lab.rows.map((r) => [
            r.option.shortName,
            r.included ? 'Yes' : 'No',
            fmtUsdM(r.result.capitalRequirement, { digits: 1 }),
            fmtUsdM(r.result.npv, { sign: true, digits: 1 }),
            fmtEmissions(r.result.lifetimeEmissions, 2),
            r.npvPerMillion === null ? '—' : `$${fmtNum(r.npvPerMillion, 2)}`,
          ]),
        },
      ],
      bullets: [
        `Priority weighting (prototype input, not a BP objective): ${PRIORITY_PRESETS[state.bpLab.priorityMode].label}.`,
        `Weighted-score preference: ${labPreferred}. ${labRec.reason}`,
        lab.bestCombo.ids.length > 0
          ? `Highest-NPV combination within the ${fmtUsdM(lab.budget, { digits: 1 })} hypothetical budget: ${lab.bestComboNames.join(' + ')} (capital ${fmtUsdM(lab.bestCombo.capital, { digits: 1 })}, modeled NPV ${fmtUsdM(lab.bestCombo.npv, { sign: true, digits: 1 })}).`
          : `No combination of options fits within the ${fmtUsdM(lab.budget, { digits: 1 })} hypothetical budget.`,
        lab.groupFrameComparison,
      ],
    },
    {
      id: 'demo-portfolio',
      heading: '5. Demonstration portfolio — synthetic data (not BP)',
      callout: {
        tone: 'sky',
        title: 'Synthetic demonstration data',
        text: `The ${pm.projectCount} demonstration projects are fictional. Committed projects represent ${fmtUsdM(pm.capitalCommitted)} of modeled capital and ${fmtUsdM(pm.totalNpv)} of modeled NPV; ${pm.pipelineCount} proposals are excluded from committed totals. Modeled annual operational emissions are ${fmtEmissions(em.annualEmissions)} from ${fmtMWh(em.annualOutputMWh)} of modeled output.`,
      },
      tables: [
        {
          caption: 'Active decisions in the demonstration workspace',
          headers: ['Decision', 'Status', 'Projects', 'Scenarios', 'Top priority score'],
          rows: prio.slice(0, 5).map((p) => [p.decision.title, p.decision.status, String(p.decision.projectIds.length), String(p.decision.scenarioIds.length), `${p.score}/100`]),
          note: 'Decision statuses are internal assessment states inside this prototype. “Approved for further assessment” is not a capital approval or financial commitment.',
        },
      ],
    },
    {
      id: 'methodology',
      heading: '6. Calculation basis and limitations',
      paragraphs: [
        `Model outputs use the deterministic EDI financial engine (calculation version ${CALCULATION_VERSION}). NPV is the sum of discounted annual cash flows including year-0 capital requirement. Levelized cost is calculated only for generation assets.`,
        `Omitted from the model: ${OMITTED_FACTORS.join('; ')}.`,
      ],
    },
  ];

  const sourceIds = new Set<string>();
  for (const f of [...usedFacts, ...targetFacts, ...planPrices]) sourceIds.add(f.sourceId);
  const sources = sourcesFor(state, sourceIds);

  return finish(base, {
    title: 'BP executive brief — public performance, strategy update and hypothetical decision context',
    subtitle: `Verified public disclosures as at the data snapshot, BP’s 15 December 2026 strategy update, and explicitly labeled hypothetical simulations. Prepared ${fmtDate(config.generatedAt)}.`,
    kpis,
    sections,
    sources,
    limitations: [...COMMON_LIMITATIONS, 'BP figures are presented as published and may be rounded; EDI does not restate or adjust BP reported results.'],
    csv: { filename: `edi-bp-executive-brief-${stampOf(config.generatedAt)}.csv`, content: factsCsv(state.facts.filter((f) => sourceIds.has(f.sourceId))) },
    facts: usedFacts,
  });
}

// ---------------------------------------------------------------------------
// 2. Portfolio summary
// ---------------------------------------------------------------------------

function buildPortfolioSummary(config: ReportConfig, state: AppState): ReportDoc {
  const base = baseDoc('portfolio-summary', config);
  const pm = computePortfolioMetrics(state.projects);
  const em = summarizeEmissions(state.projects);
  const regions = allocationByRegion(state.projects).filter((r) => r.projectCount > 0);
  const assets = allocationByAssetType(state.projects).filter((r) => r.projectCount > 0);
  const prio = priorityDecisions(state.decisions, state.scenarios, state.projects);

  const kpis: ReportKpi[] = [
    { label: 'Committed projects', value: String(pm.projectCount), note: `${pm.pipelineCount} pipeline proposals excluded from committed totals` },
    { label: 'Capital committed', value: fmtUsdM(pm.capitalCommitted, { digits: 1 }), note: 'Sum of committed project capital cost' },
    { label: 'Modeled NPV (base case)', value: fmtUsdM(pm.totalNpv, { sign: true, digits: 1 }), note: 'Base assumptions, deterministic model' },
    { label: 'Modeled annual output', value: fmtMWh(pm.annualOutputMWh), note: 'Committed projects at full annual output' },
    { label: 'Modeled annual operational emissions', value: fmtEmissions(pm.annualEmissions), note: `Intensity ${fmtIntensity(em.intensity, 'MWh')}` },
    { label: 'Active decisions', value: String(state.decisions.filter((d) => d.status !== 'Archived').length), note: `${state.decisions.length} decisions in the register` },
  ];

  const sections: ReportSection[] = [
    {
      id: 'overview',
      heading: '1. Portfolio overview',
      callout: { tone: 'sky', title: 'Synthetic demonstration portfolio', text: 'All projects, assumptions and results in this report are fictional and labeled DEMO DATA / MODEL OUTPUT. They are not BP assets, budgets or forecasts.' },
      paragraphs: [
        `The demonstration portfolio contains ${state.projects.length} fictional projects: ${pm.projectCount} committed and ${pm.pipelineCount} proposals. ${em.summaryLine}`,
        `Committed projects represent ${fmtUsdM(pm.capitalCommitted, { digits: 1 })} of capital and ${fmtUsdM(pm.totalNpv, { sign: true, digits: 1 })} of modeled base-case NPV.`,
      ],
    },
    {
      id: 'allocation',
      heading: '2. Allocation by region and asset type (committed projects)',
      tables: [
        {
          caption: 'By region',
          headers: ['Region', 'Projects', 'Capital (USD m)', 'Modeled NPV (USD m)'],
          rows: regions.map((r) => [r.region, String(r.projectCount), fmtNum(r.capital, 0), fmtSignedNum(r.npv, 0)]),
        },
        {
          caption: 'By asset type',
          headers: ['Asset type', 'Projects', 'Capital (USD m)', 'Modeled NPV (USD m)', 'Annual output', 'Annual operational emissions'],
          rows: assets.map((r) => [r.assetType, String(r.projectCount), fmtNum(r.capital, 0), fmtSignedNum(r.npv, 0), fmtMWh(r.outputMWh), fmtEmissions(r.emissions, 1)]),
        },
      ],
    },
    {
      id: 'register',
      heading: '3. Project register',
      tables: [
        {
          headers: ['ID', 'Project', 'Region', 'Asset type', 'Status', 'Capital (USD m)', 'Modeled NPV (USD m)', 'Payback', 'Lifetime output', 'Lifetime operational emissions'],
          rows: state.projects.map((p) => {
            const r = projectBaseResultCached(p);
            return [
              p.id.toUpperCase(),
              p.name,
              p.region,
              p.assetType,
              p.status,
              fmtNum(p.capitalCost, 0),
              fmtSignedNum(r.npv, 1),
              r.paybackYear === null ? 'Not reached' : String(r.paybackYear),
              fmtMWh(r.lifetimeOutput),
              fmtEmissions(r.lifetimeEmissions, 1),
            ];
          }),
          note: 'Pipeline proposals are included in the register for visibility but excluded from committed totals. Payback “Not reached” means cumulative undiscounted cash flow does not turn positive within the modeled horizon.',
        },
      ],
    },
    {
      id: 'decisions',
      heading: '4. Decisions in the register',
      tables: [
        {
          headers: ['Decision', 'Status', 'Projects', 'Scenarios', 'Priority score', 'Recorded preference'],
          rows: prio.map((p) => [
            p.decision.title,
            p.decision.status,
            String(p.decision.projectIds.length),
            String(p.decision.scenarioIds.length),
            `${p.score}/100`,
            state.scenarios.find((s) => s.id === p.decision.recommendation.preferredScenarioId)?.name ?? '—',
          ]),
          note: 'Priority score combines status urgency, modeled NPV at stake and scenario spread. Decision statuses are internal assessment states, not approvals or financial commitments.',
        },
      ],
    },
  ];

  return finish(base, {
    title: 'Portfolio summary — demonstration portfolio (synthetic)',
    subtitle: `Fictional demonstration projects with clearly labeled synthetic assumptions. Generated ${fmtDate(config.generatedAt)}.`,
    kpis,
    sections,
    sources: sourcesFor(state, state.sources.map((s) => s.id)),
    limitations: COMMON_LIMITATIONS,
    csv: { filename: `edi-portfolio-summary-${stampOf(config.generatedAt)}.csv`, content: portfolioCsv(state.projects) },
  });
}

// ---------------------------------------------------------------------------
// 3. Project brief
// ---------------------------------------------------------------------------

function buildProjectBrief(config: ReportConfig, state: AppState): ReportDoc {
  const base = baseDoc('project-brief', config);
  const p: Project | undefined = state.projects.find((x) => x.id === config.projectId) ?? state.projects[0];
  if (!p) {
    return finish(base, {
      title: 'Project brief',
      subtitle: 'No project is available in the current workspace.',
      kpis: [],
      sections: [{ id: 'empty', heading: 'No project selected', paragraphs: ['The workspace has no projects. Reset the demo workspace or add a project, then regenerate this report.'] }],
      sources: [],
      limitations: COMMON_LIMITATIONS,
      csv: { filename: `edi-project-brief-empty-${stampOf(config.generatedAt)}.csv`, content: portfolioCsv([]) },
    });
  }
  const r = projectBaseResultCached(p);
  const scenarios = state.scenarios.filter((s) => s.projectId === p.id);
  const decisions = state.decisions.filter((d) => d.projectIds.includes(p.id) || d.scenarioIds.some((sid) => scenarios.some((s) => s.id === sid)));
  const lcoeEligible = isLevelizedCostEligible(p.assetType);

  const kpis: ReportKpi[] = [
    { label: 'Capital cost', value: fmtUsdM(p.capitalCost, { digits: 1 }), note: `${p.assetType} · ${p.region} · ${p.status}` },
    { label: 'Modeled base NPV', value: fmtUsdM(r.npv, { sign: true, digits: 1 }), note: `Discount rate ${fmtNum(p.discountRate * 100, 1)}%` },
    { label: 'Payback', value: r.paybackYear === null ? 'Not reached' : `${r.paybackYear} (${r.paybackPeriodYears}y)`, note: 'Cumulative undiscounted cash flow' },
    { label: 'Annual output', value: fmtMWh(p.annualOutputMWh), note: 'Submitted sponsor assumption' },
    { label: 'Emissions intensity', value: fmtIntensity(p.emissionsFactor, 'MWh'), note: 'Operational Scope 1 & 2 factor (demo)' },
    { label: 'Lifetime operational emissions', value: fmtEmissions(r.lifetimeEmissions, 2), note: isCommitted(p) ? 'Committed project' : 'Pipeline proposal — excluded from committed totals' },
  ];

  const assumptionRows: Array<[string, string]> = [
    ['Region', `${p.region} · ${p.country}`],
    ['Asset type', p.assetType],
    ['Status', p.status],
    ['Sponsor', p.sponsor ?? 'EDI Demo Portfolio'],
    ['Capital cost', fmtUsdM(p.capitalCost, { digits: 1 })],
    ['Annual operating cost', fmtUsdM(p.annualOperatingCost, { digits: 1 })],
    ['Opex inflation', `${fmtNum(p.opexInflation * 100, 2)}%`],
    ['Annual output', fmtMWh(p.annualOutputMWh)],
    ['Energy price', `$${fmtNum(p.energyPricePerMWh, 2)}/MWh`],
    ['Emissions factor', `${p.emissionsFactor} tCO2e/MWh`],
    ['Carbon price', `$${fmtNum(p.carbonPrice, 0)}/tCO2e`],
    ['Start year', String(p.startYear)],
    ['Analysis horizon', `${p.analysisYears} years`],
    ['Discount rate', `${fmtNum(p.discountRate * 100, 2)}%`],
  ];

  const resultRows: Array<[string, string]> = [
    ['Capital requirement (year 0)', fmtUsdM(r.capitalRequirement, { digits: 1 })],
    ['NPV', fmtUsdM(r.npv, { sign: true, digits: 2 })],
    ['Total discounted operating cash flow', fmtUsdM(r.totalDiscountedCashFlow, { digits: 2 })],
    ['Payback year', r.paybackYear === null ? 'Not reached within horizon' : `${r.paybackYear} (${r.paybackPeriodYears} years from year 0)`],
    ['Levelized cost', r.levelizedCost === null ? `Not applicable${lcoeEligible ? '' : ' for this asset type'}` : `$${fmtNum(r.levelizedCost, 2)}/MWh`],
    ['Capital efficiency (NPV per USD of capital)', r.capitalEfficiency === null ? '—' : `${fmtNum(r.capitalEfficiency, 3)}×`],
    ['Lifetime output', fmtMWh(r.lifetimeOutput)],
    ['Lifetime operational emissions', fmtEmissions(r.lifetimeEmissions, 2)],
    ['Emissions intensity (lifetime)', fmtIntensity(r.lifetimeEmissionsIntensity, 'MWh')],
    ['First revenue year', r.firstRevenueYear === null ? 'None within horizon' : String(r.firstRevenueYear)],
  ];

  const sections: ReportSection[] = [
    {
      id: 'overview',
      heading: '1. Project overview',
      callout: { tone: 'sky', title: 'Synthetic demonstration project', text: `${p.name} is a fictional project in the EDI demonstration portfolio. Its assumptions and results are demo data and model output, not BP economics.` },
      paragraphs: [p.description || 'No project description was provided.'],
      tables: [
        {
          caption: 'Submitted assumptions',
          headers: ['Assumption', 'Value'],
          rows: assumptionRows,
        },
      ],
    },
    {
      id: 'results',
      heading: '2. Base-case model results',
      tables: [
        {
          caption: `Base case computed with the EDI financial engine (${r.calculationVersion})`,
          headers: ['Result', 'Value'],
          rows: resultRows,
          note: 'Results depend entirely on the assumptions above. Tax, royalties, financing, grants and decommissioning are excluded.',
        },
      ],
    },
    {
      id: 'risks',
      heading: '3. Milestones and risks',
      tables: [
        {
          caption: 'Milestones',
          headers: ['Milestone', 'Due date', 'Status'],
          rows: p.milestones.length ? p.milestones.map((m) => [m.label, fmtDate(m.dueDate), m.status]) : [['No milestones recorded', '—', '—']],
        },
        {
          caption: 'Risk register',
          headers: ['Risk', 'Likelihood', 'Impact', 'Mitigation'],
          rows: p.risks.length ? p.risks.map((k) => [k.label, k.likelihood, k.impact, k.mitigation]) : [['No risks recorded', '—', '—', '—']],
        },
      ],
    },
    {
      id: 'scenarios',
      heading: '4. Linked scenarios',
      tables: [
        {
          caption: 'Scenarios for this project',
          headers: ['ID', 'Scenario', 'Type', 'Modeled NPV', 'Payback', 'Lifetime operational emissions'],
          rows: scenarios.length
            ? scenarios.map((s) => {
                const sr = resultForScenario(s, state.projects);
                return [s.id.toUpperCase(), s.name, s.isDemoPreset ? 'Template preset' : 'User scenario', fmtUsdM(sr.npv, { sign: true, digits: 1 }), sr.paybackYear === null ? 'Not reached' : String(sr.paybackYear), fmtEmissions(sr.lifetimeEmissions, 2)];
              })
            : [['—', 'No scenarios linked', '—', '—', '—', '—']],
        },
        {
          caption: 'Decision history',
          headers: ['Decision', 'Status', 'Updated'],
          rows: decisions.length ? decisions.map((d) => [d.title, d.status, fmtDate(d.updatedAt)]) : [['No decisions reference this project', '—', '—']],
        },
      ],
    },
  ];

  return finish(base, {
    title: `Project brief — ${p.name}`,
    subtitle: `Fictional demonstration project (${p.id.toUpperCase()}) · ${p.assetType} · ${p.region}. Generated ${fmtDate(config.generatedAt)}.`,
    kpis,
    sections,
    sources: [],
    limitations: [...COMMON_LIMITATIONS, 'Levelized cost is only meaningful for generation assets and is shown as not applicable otherwise.'],
    csv: { filename: `edi-project-brief-${p.id}-${stampOf(config.generatedAt)}.csv`, content: portfolioCsv([p]) },
  });
}

// ---------------------------------------------------------------------------
// 4. Scenario comparison
// ---------------------------------------------------------------------------

function buildScenarioComparison(config: ReportConfig, state: AppState): ReportDoc {
  const base = baseDoc('scenario-comparison', config);
  let scenarios: Scenario[] = (config.scenarioIds && config.scenarioIds.length >= 2 ? config.scenarioIds : state.compareIds)
    .map((id) => state.scenarios.find((s) => s.id === id))
    .filter((s): s is Scenario => Boolean(s))
    .slice(0, 4);
  if (scenarios.length < 2) {
    scenarios = state.scenarios.slice(0, 3);
  }
  const mode = 'financial' as const;
  const weights = PRIORITY_PRESETS[mode].weights;
  const items = scenarios.map((s) => ({ scenarioId: s.id, name: `${s.name} (${s.id.toUpperCase()})`, result: resultForScenario(s, state.projects) }));
  const detail = buildRecommendation(items, weights, mode, config.generatedAt, 'Add at least two scenarios to compare.');
  const comparison = detail.comparison;
  const preferred = comparison.rows.find((r) => r.isBestOverall);
  const conditions = describeReversalConditions(comparison);
  const norm = normalizeWeights(weights);
  const bestNpv = Math.max(...comparison.rows.map((r) => r.npv));

  const kpis: ReportKpi[] = [
    { label: 'Scenarios compared', value: String(scenarios.length), note: 'Up to four scenarios, ranked by weighted score' },
    { label: 'Preferred scenario (weighted score)', value: preferred?.name ?? '—', note: preferred ? `Overall score ${fmtNum(preferred.score, 1)} / 100` : undefined },
    { label: 'Highest modeled NPV', value: fmtUsdM(bestNpv, { sign: true, digits: 1 }), note: comparison.bestBy.financial ?? '—' },
    { label: 'Lowest lifetime operational emissions', value: comparison.rows.find((r) => r.best.emissions)?.name ?? '—', note: comparison.rows.find((r) => r.best.emissions) ? fmtEmissions(comparison.rows.find((r) => r.best.emissions)!.lifetimeEmissions, 2) : undefined },
    { label: 'Weighting', value: PRIORITY_PRESETS[mode].label, note: `Financial ${Math.round(norm.financial * 100)}% · Emissions ${Math.round(norm.emissions * 100)}% · Capital efficiency ${Math.round(norm.capitalEfficiency * 100)}% (default report weighting)` },
  ];

  const sections: ReportSection[] = [
    {
      id: 'recommendation',
      heading: '1. Recommendation',
      callout: { tone: 'lime', title: preferred ? `Preferred: ${preferred.name}` : 'No preference', text: `${detail.reason}${comparison.tied ? ' The top scores are tied — treat the preference as indicative only.' : ''}` },
      bullets: conditions,
      paragraphs: [
        'Recommendations are generated from scenario model outputs with adjustable prototype weights. They are not BP analysis, forecasts or investment advice.',
        ...comparison.notes,
      ],
    },
    {
      id: 'kpis',
      heading: '2. Scenario KPI comparison',
      tables: [
        {
          headers: ['Rank', 'Scenario', 'Score', 'Modeled NPV', 'Lifetime operational emissions', 'Capital requirement', 'Capital efficiency', 'Payback', 'Levelized cost', 'Lifetime output'],
          rows: comparison.rows.map((row) => {
            const s = scenarios.find((x) => x.id === row.scenarioId);
            const r = items.find((i) => i.scenarioId === row.scenarioId)?.result;
            const eligible = s ? isLevelizedCostEligible(state.projects.find((p) => p.id === s.projectId)?.assetType ?? 'Solar') : false;
            return [
              `#${row.rank}`,
              row.name,
              `${fmtNum(row.score, 1)}${row.isBestOverall ? ' · preferred' : ''}`,
              `${fmtUsdM(row.npv, { sign: true, digits: 1 })}${row.best.financial ? ' · best' : ''}`,
              `${fmtEmissions(row.lifetimeEmissions, 2)}${row.best.emissions ? ' · best' : ''}`,
              fmtUsdM(row.capitalRequirement, { digits: 1 }),
              `${row.capitalEfficiency === null ? '—' : `${fmtNum(row.capitalEfficiency, 2)}×`}${row.best.capitalEfficiency ? ' · best' : ''}`,
              r?.paybackYear === null || !r ? 'Not reached' : `${r.paybackYear} (${r.paybackPeriodYears}y)`,
              !r || r.levelizedCost === null ? (eligible ? '—' : 'Not applicable') : `$${fmtNum(r.levelizedCost, 2)}/MWh`,
              fmtMWh(r?.lifetimeOutput ?? 0),
            ];
          }),
          note: '“Best” marks the top scenario on each metric independently of the weighted score. Lower emissions rank better; capital efficiency is NPV per dollar of capital requirement.',
        },
      ],
    },
    {
      id: 'scoring',
      heading: '3. How the weighted score is calculated',
      paragraphs: [
        'Each metric is normalised from 0 to 100 across the compared scenarios: higher NPV is better, lower lifetime operational emissions are better, and higher capital efficiency (NPV per dollar of capital) is better. Each normalised score is multiplied by its weight and summed to the overall score out of 100. When all compared scenarios share the same value on a metric, that metric contributes its weight fully to every scenario.',
        `Weights used in this report: financial value ${fmtNum(norm.financial * 100, 0)}%, lower emissions ${fmtNum(norm.emissions * 100, 0)}%, capital efficiency ${fmtNum(norm.capitalEfficiency * 100, 0)}%.`,
      ],
      tables: [
        {
          caption: 'Score breakdown',
          headers: ['Scenario', 'Component', 'Raw value', 'Normalised (0–100)', 'Weight', 'Contribution'],
          rows: comparison.rows.flatMap((row) =>
            row.breakdown.map((b) => [
              row.name,
              b.label,
              b.rawValue,
              fmtNum(b.normalized, 1),
              `${fmtNum(b.weight * 100, 0)}%`,
              fmtNum(b.contribution, 1),
            ]),
          ),
        },
      ],
    },
    {
      id: 'assumptions',
      heading: '4. Assumption differences',
      tables: [
        {
          headers: ['Assumption', ...scenarios.map((s) => s.name), ''],
          rows: ASSUMPTION_ROWS.map((def) => {
            const values = scenarios.map((s) => fmtAssumption(s.assumptions, def));
            const differs = new Set(scenarios.map((s) => s.assumptions[def.key])).size > 1;
            return [def.label, ...values, differs ? 'Differs' : 'Same'];
          }),
          note: 'Differences are highlighted to help explain why results diverge. Scenarios on different projects will naturally differ on output, capex, price and emissions intensity.',
        },
      ],
    },
    {
      id: 'methodology',
      heading: '5. Methodology and limitations',
      paragraphs: [
        `Calculated with the EDI financial engine (${CALCULATION_VERSION}). ${METHODOLOGY.npv}`,
        METHODOLOGY.emissions,
        `Omitted from the model: ${OMITTED_FACTORS.join('; ')}.`,
      ],
    },
  ];

  return finish(base, {
    title: 'Scenario comparison — weighted model assessment',
    subtitle: `Comparison of ${scenarios.length} demonstration scenarios. Generated ${fmtDate(config.generatedAt)} with default “Financial value” report weighting.`,
    kpis,
    sections,
    sources: [],
    limitations: [...COMMON_LIMITATIONS, 'The weighted score depends on the chosen weights; different weights can change the preferred scenario.'],
    csv: { filename: `edi-scenario-comparison-${stampOf(config.generatedAt)}.csv`, content: scenariosCsv(scenarios, state.projects) },
  });
}

// ---------------------------------------------------------------------------
// 5. Emissions assessment
// ---------------------------------------------------------------------------

function buildEmissionsAssessment(config: ReportConfig, state: AppState): ReportDoc {
  const base = baseDoc('emissions-assessment', config);
  const em = summarizeEmissions(state.projects);
  const emFY25 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2025');
  const emFY24 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2024');
  const emFY19 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2019 baseline');
  const redFY25 = findFact(state.facts, 'emissions_reduction_vs_2019', 'FY 2025');
  const target = findFact(state.facts, 'target_emissions_reduction_2030', 'By 2030 vs 2019');
  const committed = state.projects.filter(isCommitted);

  const calculated =
    typeof emFY25?.value === 'number' && typeof emFY19?.value === 'number' && emFY19.value !== 0 ? (1 - emFY25.value / emFY19.value) * 100 : null;

  const kpis: ReportKpi[] = [
    { label: 'BP operational Scope 1 & 2 · FY 2025', value: factDisplay(emFY25), note: `Published reduction vs 2019: ${factDisplay(redFY25)}`, provenance: PROVENANCE_META['verified-fact'].label },
    { label: 'BP operational Scope 1 & 2 · 2019 baseline', value: factDisplay(emFY19), note: `FY 2024 comparative: ${factDisplay(emFY24)}`, provenance: PROVENANCE_META['verified-fact'].label },
    { label: 'EDI calculation from published figures', value: calculated === null ? '—' : `−${fmtNum(calculated, 1)}%`, note: 'Calculated by EDI and shown separately from BP’s published ~37%', provenance: 'Calculated · not published' },
    { label: 'BP 2030 target (operated Scope 1 & 2)', value: target?.originalValue ?? factValueText(target), note: 'Operational emissions vs 2019 baseline', provenance: PROVENANCE_META['public-guidance'].label },
    { label: 'Demo portfolio annual operational emissions', value: fmtEmissions(em.annualEmissions, 2), note: `${committed.length} committed synthetic projects · model estimate`, provenance: PROVENANCE_META['model-estimate'].label },
    { label: 'Demo portfolio emissions intensity', value: fmtIntensity(em.intensity, 'MWh'), note: 'Output-weighted · synthetic factors', provenance: PROVENANCE_META['demo-data'].label },
  ];

  const sections: ReportSection[] = [
    {
      id: 'boundary',
      heading: '1. Reporting boundary',
      callout: {
        tone: 'sky',
        title: 'Operational Scope 1 and 2 only',
        text: 'Included: operational Scope 1 and 2 emissions within the operational boundary. Excluded: Scope 3 value-chain emissions, product use, sold-product carbon intensity, avoided emissions, offsets and lifecycle accounting. Demo figures are not comparable with BP’s reported figures.',
      },
    },
    {
      id: 'bp-facts',
      heading: '2. BP public operational emissions — verified context',
      paragraphs: ['Published company-wide figures, shown separately from the demonstration portfolio and not used as model inputs.'],
      tables: [
        {
          headers: ['Measure', 'Period', 'Value', 'Source', 'Type'],
          rows: [
            [emFY25?.metricName ?? 'Operational Scope 1 & 2 emissions', emFY25?.periodLabel ?? 'FY 2025', factDisplay(emFY25), emFY25?.sourceId ?? '—', 'Verified public fact'],
            [emFY24?.metricName ?? 'Operational Scope 1 & 2 emissions', emFY24?.periodLabel ?? 'FY 2024', factDisplay(emFY24), emFY24?.sourceId ?? '—', 'Verified public fact'],
            ['2019 baseline', emFY19?.periodLabel ?? 'FY 2019 baseline', factDisplay(emFY19), emFY19?.sourceId ?? '—', 'Verified public fact'],
            ['Reduction vs 2019 baseline (published)', redFY25?.periodLabel ?? 'FY 2025', factDisplay(redFY25), redFY25?.sourceId ?? '—', 'Verified public fact (rounded by BP)'],
            ['EDI calculation from published figures', 'FY 2019 → FY 2025', calculated === null ? '—' : `−${fmtNum(calculated, 1)}%`, 'Calculated from BP_ESG_2025 facts', 'Calculated · not published'],
            [target?.metricName ?? 'Scope 1 and 2 operated emissions reduction target', target?.periodLabel ?? 'By 2030 vs 2019', target?.originalValue ?? factValueText(target), target?.sourceId ?? '—', 'Published target'],
          ],
        },
      ],
    },
    {
      id: 'demo',
      heading: '3. Demonstration portfolio — modeled operational emissions (synthetic)',
      paragraphs: [em.summaryLine, 'Emissions are modeled as annual output × emissions factor for each project. Portfolio totals include committed projects only; proposals are listed separately.'],
      tables: [
        {
          caption: 'Project-level modeled operational emissions',
          headers: ['ID', 'Project', 'Asset type', 'Status', 'Annual output', 'Factor (tCO2e/MWh)', 'Annual emissions', 'Lifetime emissions', 'Base NPV'],
          rows: state.projects.map((p) => {
            const r = projectBaseResultCached(p);
            return [
              p.id.toUpperCase(),
              p.name,
              p.assetType,
              p.status,
              fmtMWh(p.annualOutputMWh),
              fmtNum(p.emissionsFactor, 3),
              fmtEmissions(p.annualOutputMWh * p.emissionsFactor, 1),
              fmtEmissions(r.lifetimeEmissions, 2),
              fmtUsdM(r.npv, { sign: true, digits: 1 }),
            ];
          }),
          note: 'Emissions factors are synthetic and editable in the Emissions page within 0–2 tCO2e/MWh. Lifetime emissions assume the modeled output profile at a constant factor.',
        },
        {
          caption: 'Committed portfolio by asset type',
          headers: ['Asset type', 'Projects', 'Annual output', 'Annual operational emissions'],
          rows: em.byAsset.filter((r) => r.projectCount > 0).map((r) => [r.assetType, String(r.projectCount), fmtMWh(r.outputMWh), fmtEmissions(r.emissions, 1)]),
        },
      ],
    },
  ];

  const srcIds = [emFY25?.sourceId, emFY24?.sourceId, emFY19?.sourceId, redFY25?.sourceId, target?.sourceId].filter((x): x is string => Boolean(x));
  return finish(base, {
    title: 'Emissions assessment — operational Scope 1 & 2 boundary',
    subtitle: `BP public disclosures as verified context and modeled emissions for the synthetic demonstration portfolio. Generated ${fmtDate(config.generatedAt)}.`,
    kpis,
    sections,
    sources: sourcesFor(state, srcIds),
    limitations: [...COMMON_LIMITATIONS, 'The public BP figures are company-wide operational emissions and are not additive with, or comparable to, the demonstration portfolio estimates.'],
    csv: { filename: `edi-emissions-assessment-${stampOf(config.generatedAt)}.csv`, content: emissionsCsv(state.projects) },
    facts: [emFY25, emFY24, emFY19, redFY25, target].filter((f): f is FactRecord => Boolean(f)),
  });
}

// ---------------------------------------------------------------------------
// 6. Decision review
// ---------------------------------------------------------------------------

function buildDecisionReview(config: ReportConfig, state: AppState): ReportDoc {
  const base = baseDoc('decision-review', config);
  const d: Decision | undefined = state.decisions.find((x) => x.id === config.decisionId) ?? state.decisions[0];
  if (!d) {
    return finish(base, {
      title: 'Decision review',
      subtitle: 'No decision is available in the current workspace.',
      kpis: [],
      sections: [{ id: 'empty', heading: 'No decision selected', paragraphs: ['The workspace has no decisions. Create a decision in Decision Studio, then regenerate this report.'] }],
      sources: [],
      limitations: COMMON_LIMITATIONS,
      csv: { filename: `edi-decision-review-empty-${stampOf(config.generatedAt)}.csv`, content: 'decisionId,title,status\n' },
    });
  }

  const scenarios = d.scenarioIds.map((sid) => state.scenarios.find((s) => s.id === sid)).filter((s): s is Scenario => Boolean(s));
  const projects = d.projectIds.map((pid) => state.projects.find((p) => p.id === pid)).filter((p): p is Project => Boolean(p));
  const items = scenarios.map((s) => ({ scenarioId: s.id, name: s.name, result: resultForScenario(s, state.projects) }));
  const detail = buildRecommendation(items, d.priorityWeights, d.priorityMode, config.generatedAt, 'No scenarios linked.');
  const comparison = detail.comparison;
  const preferredId = d.recommendation.preferredScenarioId ?? comparison.rows.find((r) => r.isBestOverall)?.scenarioId ?? null;
  const preferredRow = comparison.rows.find((r) => r.scenarioId === preferredId) ?? null;
  const norm = normalizeWeights(d.priorityWeights);
  const notes = [...d.reviewNotes].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const actSet = new Set(d.activityIds);
  const activity = state.activities.filter((a) => actSet.has(a.id) || (a.entityType === 'decision' && a.entityId === d.id)).sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const kpis: ReportKpi[] = [
    { label: 'Status', value: d.status, note: 'Internal assessment state — not a capital approval' },
    { label: 'Preferred scenario (recorded)', value: scenarios.find((s) => s.id === d.recommendation.preferredScenarioId)?.name ?? '—', note: `Recorded ${fmtDate(d.recommendation.generatedAt)}` },
    { label: 'Top score now', value: preferredRow ? `${fmtNum(preferredRow.score, 1)} / 100` : '—', note: `Recomputed with ${PRIORITY_PRESETS[d.priorityMode].label} weighting` },
    { label: 'Linked scenarios', value: String(scenarios.length), note: `${projects.length} linked project${projects.length === 1 ? '' : 's'}` },
    { label: 'Last updated', value: fmtDate(d.updatedAt), note: `Created ${fmtDate(d.createdAt)}` },
  ];

  const sections: ReportSection[] = [
    {
      id: 'summary',
      heading: '1. Decision summary',
      callout: {
        tone: 'amber',
        title: 'Assessment record only',
        text: '“Approved for further assessment” records that an assessment may progress to deeper study inside this prototype. It does not approve capital, create a financial commitment or represent a BP investment decision.',
      },
      paragraphs: [`Business question: ${d.businessQuestion}`],
      tables: [
        {
          headers: ['Field', 'Value'],
          rows: [
            ['Decision', `${d.id.toUpperCase()} · ${d.title}`],
            ['Status', d.status],
            ['Linked projects', projects.length ? projects.map((p) => `${p.name} (${p.id.toUpperCase()})`).join('; ') : 'None'],
            ['Priority mode', PRIORITY_PRESETS[d.priorityMode].label],
            ['Weights (normalised)', `Financial ${fmtNum(norm.financial * 100, 0)}% · Emissions ${fmtNum(norm.emissions * 100, 0)}% · Capital efficiency ${fmtNum(norm.capitalEfficiency * 100, 0)}%`],
            ['Created / updated', `${fmtDateTime(d.createdAt)} / ${fmtDateTime(d.updatedAt)}`],
          ],
        },
      ],
    },
    {
      id: 'scenarios',
      heading: '2. Linked scenarios and model outputs',
      tables: [
        {
          headers: ['Rank', 'Scenario', 'Score', 'Modeled NPV', 'Capital requirement', 'Capital efficiency', 'Lifetime operational emissions', 'Preferred'],
          rows: comparison.rows.map((row) => [
            `#${row.rank}`,
            row.name,
            fmtNum(row.score, 1),
            fmtUsdM(row.npv, { sign: true, digits: 1 }),
            fmtUsdM(row.capitalRequirement, { digits: 1 }),
            row.capitalEfficiency === null ? '—' : `${fmtNum(row.capitalEfficiency, 2)}×`,
            fmtEmissions(row.lifetimeEmissions, 2),
            row.scenarioId === preferredId ? 'Yes' : '',
          ]),
        },
      ],
    },
    {
      id: 'recommendation',
      heading: '3. Recommendation and reversal conditions',
      paragraphs: [`Preferred scenario: ${scenarios.find((s) => s.id === preferredId)?.name ?? '—'}. ${detail.reason}`],
      tables: [
        { caption: 'Supporting metrics', headers: ['Metric', 'Value'], rows: detail.supportingMetrics.map((m) => [m.label, m.value]) },
      ],
      bullets: detail.conditions,
    },
    {
      id: 'record',
      heading: '4. Review record',
      tables: [
        {
          caption: 'Review notes (oldest first)',
          headers: ['Timestamp', 'Author', 'Note'],
          rows: notes.length ? notes.map((n) => [fmtDateTime(n.timestamp), PERSONA_LABELS[n.author] ?? n.author, n.text]) : [['—', '—', 'No review notes recorded.']],
        },
        {
          caption: 'Activity history',
          headers: ['Timestamp', 'Type', 'Persona', 'Summary'],
          rows: activity.length ? activity.map((a) => [fmtDateTime(a.timestamp), a.type, PERSONA_LABELS[a.persona] ?? a.persona, a.summary]) : [['—', '—', '—', 'No activity recorded.']],
        },
      ],
    },
  ];

  return finish(base, {
    title: `Decision review — ${d.title}`,
    subtitle: `Assessment record ${d.id.toUpperCase()} · status “${d.status}”. Generated ${fmtDate(config.generatedAt)}.`,
    kpis,
    sections,
    sources: [],
    limitations: [...COMMON_LIMITATIONS, 'Statuses and recommendations record an internal prototype workflow only and are not BP decisions.'],
    csv: { filename: `edi-decision-review-${d.id}-${stampOf(config.generatedAt)}.csv`, content: decisionCsv(d, state.scenarios, state.projects) },
  });
}

export function buildReportDoc(config: ReportConfig, state: AppState): ReportDoc {
  switch (config.type) {
    case 'executive-brief':
      return buildExecutiveBrief(config, state);
    case 'portfolio-summary':
      return buildPortfolioSummary(config, state);
    case 'project-brief':
      return buildProjectBrief(config, state);
    case 'scenario-comparison':
      return buildScenarioComparison(config, state);
    case 'emissions-assessment':
      return buildEmissionsAssessment(config, state);
    case 'decision-review':
    default:
      return buildDecisionReview(config, state);
  }
}

export function reportTypeFromParam(value: string | null): ReportType {
  const found = REPORT_TYPES.find((r) => r.type === value);
  return found ? found.type : 'executive-brief';
}
