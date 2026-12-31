// Transparent weighted scoring used for scenario ranking, decision recommendations and
// the prototype strategy-alignment assessment. All outputs derive from engine results.

import type {
  PriorityMode,
  PriorityWeights,
  RecommendationSnapshot,
  ScenarioAssumptions,
  ScenarioResult,
  StrategyAssessment,
  StrategyDimension,
  StrategyScore,
  StrategyWeights,
} from '@/types/models';
import { STRATEGY_DIMENSIONS } from '@/types/models';
import { fmtEmissions, fmtPct, fmtUsdM } from '@/domain/format';
import { runStressTests } from '@/domain/finance';

export const PRIORITY_PRESETS: Record<PriorityMode, { label: string; description: string; weights: PriorityWeights }> = {
  financial: {
    label: 'Financial value',
    description: 'Emphasises modeled NPV',
    weights: { financial: 70, emissions: 15, capitalEfficiency: 15 },
  },
  emissions: {
    label: 'Lower emissions',
    description: 'Emphasises lower lifetime operational emissions',
    weights: { financial: 15, emissions: 70, capitalEfficiency: 15 },
  },
  'capital-efficiency': {
    label: 'Capital efficiency',
    description: 'Emphasises NPV per dollar of capital',
    weights: { financial: 20, emissions: 15, capitalEfficiency: 65 },
  },
  balanced: {
    label: 'Balanced outcome',
    description: 'Equal weights for financial value, emissions and capital efficiency',
    weights: { financial: 1 / 3, emissions: 1 / 3, capitalEfficiency: 1 / 3 },
  },
};

export const DEFAULT_STRATEGY_WEIGHTS: StrategyWeights = {
  cashGeneration: 20,
  capitalDiscipline: 15,
  operationalReliability: 15,
  balanceSheetResilience: 15,
  portfolioSimplification: 10,
  shareholderValue: 15,
  emissionsPerformance: 10,
};

export interface CompareItem {
  scenarioId: string;
  name: string;
  result: ScenarioResult;
}

export interface ScoreBreakdown {
  key: 'financial' | 'emissions' | 'capitalEfficiency';
  label: string;
  rawValue: string;
  normalized: number;
  weight: number;
  contribution: number;
}

export interface ScenarioScoreRow {
  scenarioId: string;
  name: string;
  npv: number;
  lifetimeEmissions: number;
  capitalRequirement: number;
  capitalEfficiency: number | null;
  normalized: { financial: number; emissions: number; capitalEfficiency: number };
  score: number;
  rank: number;
  isBestOverall: boolean;
  best: { financial: boolean; emissions: boolean; capitalEfficiency: boolean };
  breakdown: ScoreBreakdown[];
}

export interface ScenarioComparison {
  rows: ScenarioScoreRow[];
  weights: PriorityWeights;
  totalWeight: number;
  bestBy: { financial: string | null; emissions: string | null; capitalEfficiency: string | null };
  preferredScenarioId: string | null;
  tied: boolean;
  notes: string[];
}

export function normalizeWeights(w: PriorityWeights): PriorityWeights {
  const total = Math.max(0, w.financial) + Math.max(0, w.emissions) + Math.max(0, w.capitalEfficiency);
  if (total <= 0) return { financial: 1, emissions: 1, capitalEfficiency: 1 };
  return {
    financial: Math.max(0, w.financial) / total,
    emissions: Math.max(0, w.emissions) / total,
    capitalEfficiency: Math.max(0, w.capitalEfficiency) / total,
  };
}

function minMax(value: number, min: number, max: number, higherIsBetter: boolean): number {
  if (max - min < 1e-9) return 0.5; // no dispersion: neutral score for every scenario
  const t = (value - min) / (max - min);
  return higherIsBetter ? t : 1 - t;
}

export function compareScenarios(items: CompareItem[], rawWeights: PriorityWeights): ScenarioComparison {
  const w = normalizeWeights(rawWeights);
  const notes: string[] = [];
  if (items.length === 0) {
    return {
      rows: [],
      weights: w,
      totalWeight: 0,
      bestBy: { financial: null, emissions: null, capitalEfficiency: null },
      preferredScenarioId: null,
      tied: false,
      notes: ['Select at least two scenarios to compare.'],
    };
  }
  const npvs = items.map((i) => i.result.npv);
  const emissions = items.map((i) => i.result.lifetimeEmissions);
  const effs = items.map((i) => i.result.capitalEfficiency ?? 0);
  const minNpv = Math.min(...npvs);
  const maxNpv = Math.max(...npvs);
  const minEm = Math.min(...emissions);
  const maxEm = Math.max(...emissions);
  const minEff = Math.min(...effs);
  const maxEff = Math.max(...effs);
  if (maxEm - minEm < 1e-9) notes.push('All compared scenarios have identical modeled operational emissions, so the emissions weight does not differentiate them.');
  if (maxNpv - minNpv < 1e-9) notes.push('All compared scenarios have identical modeled NPV, so the financial weight does not differentiate them.');
  if (maxEff - minEff < 1e-9) notes.push('All compared scenarios have identical capital efficiency.');

  const rows: ScenarioScoreRow[] = items.map((item) => {
    const nf = minMax(item.result.npv, minNpv, maxNpv, true);
    const ne = minMax(item.result.lifetimeEmissions, minEm, maxEm, false);
    const nc = minMax(item.result.capitalEfficiency ?? 0, minEff, maxEff, true);
    const score = 100 * (w.financial * nf + w.emissions * ne + w.capitalEfficiency * nc);
    return {
      scenarioId: item.scenarioId,
      name: item.name,
      npv: item.result.npv,
      lifetimeEmissions: item.result.lifetimeEmissions,
      capitalRequirement: item.result.capitalRequirement,
      capitalEfficiency: item.result.capitalEfficiency,
      normalized: { financial: nf, emissions: ne, capitalEfficiency: nc },
      score,
      rank: 0,
      isBestOverall: false,
      best: { financial: false, emissions: false, capitalEfficiency: false },
      breakdown: [
        {
          key: 'financial' as const,
          label: 'Financial value (NPV)',
          rawValue: fmtUsdM(item.result.npv),
          normalized: nf,
          weight: w.financial,
          contribution: 100 * w.financial * nf,
        },
        {
          key: 'emissions' as const,
          label: 'Lower lifetime emissions',
          rawValue: fmtEmissions(item.result.lifetimeEmissions),
          normalized: ne,
          weight: w.emissions,
          contribution: 100 * w.emissions * ne,
        },
        {
          key: 'capitalEfficiency' as const,
          label: 'Capital efficiency (NPV / capital)',
          rawValue: item.result.capitalEfficiency === null ? 'n/a' : `${item.result.capitalEfficiency.toFixed(2)}×`,
          normalized: nc,
          weight: w.capitalEfficiency,
          contribution: 100 * w.capitalEfficiency * nc,
        },
      ],
    };
  });

  const sorted = [...rows].sort((a, b) => b.score - a.score || b.npv - a.npv || a.scenarioId.localeCompare(b.scenarioId));
  sorted.forEach((r, idx) => {
    r.rank = idx + 1;
  });
  rows[0].isBestOverall = false;
  sorted[0].isBestOverall = true;
  const tied = sorted.length > 1 && Math.abs(sorted[0].score - sorted[1].score) < 0.05;

  const pick = (fn: (r: ScenarioScoreRow) => number, dir: 'max' | 'min') => {
    const vals = rows.map(fn);
    const target = dir === 'max' ? Math.max(...vals) : Math.min(...vals);
    return rows.filter((r) => Math.abs(fn(r) - target) < 1e-9).map((r) => r.scenarioId);
  };
  const bestNpv = pick((r) => r.npv, 'max');
  const bestEm = pick((r) => r.lifetimeEmissions, 'min');
  const bestEff = pick((r) => r.capitalEfficiency ?? 0, 'max');
  rows.forEach((r) => {
    r.best = {
      financial: bestNpv.includes(r.scenarioId),
      emissions: bestEm.includes(r.scenarioId),
      capitalEfficiency: bestEff.includes(r.scenarioId),
    };
  });

  return {
    rows,
    weights: w,
    totalWeight: rawWeights.financial + rawWeights.emissions + rawWeights.capitalEfficiency,
    bestBy: {
      financial: bestNpv.length === 1 ? bestNpv[0] : null,
      emissions: bestEm.length === 1 ? bestEm[0] : null,
      capitalEfficiency: bestEff.length === 1 ? bestEff[0] : null,
    },
    preferredScenarioId: sorted[0].scenarioId,
    tied,
    notes,
  };
}

export interface RecommendationDetail {
  snapshot: RecommendationSnapshot;
  reason: string;
  supportingMetrics: Array<{ label: string; value: string }>;
  conditions: string[];
  comparison: ScenarioComparison;
}

export function buildRecommendation(
  items: CompareItem[],
  rawWeights: PriorityWeights,
  priorityMode: PriorityMode,
  nowIso: string,
  emptyText = 'Add scenarios to generate a recommendation from the model outputs.',
): RecommendationDetail {
  const comparison = compareScenarios(items, rawWeights);
  if (items.length === 0) {
    return {
      snapshot: { preferredScenarioId: null, text: emptyText, priorityMode, generatedAt: nowIso, ranking: [] },
      reason: emptyText,
      supportingMetrics: [],
      conditions: [],
      comparison,
    };
  }
  const byId = new Map(items.map((i) => [i.scenarioId, i]));
  const sorted = [...comparison.rows].sort((a, b) => a.rank - b.rank);
  const top = sorted[0];
  const topItem = byId.get(top.scenarioId)!;
  const maxNpvRow = [...comparison.rows].sort((a, b) => b.npv - a.npv)[0];
  const minEmRow = [...comparison.rows].sort((a, b) => a.lifetimeEmissions - b.lifetimeEmissions)[0];
  const effRows = comparison.rows.filter((r) => r.capitalEfficiency !== null).sort((a, b) => (b.capitalEfficiency ?? 0) - (a.capitalEfficiency ?? 0));
  const bestEff = effRows[0];

  const sentences: string[] = [];
  if (items.length === 1) {
    sentences.push(`${top.name} is the only scenario linked. Add another scenario to compare.`);
  } else if (comparison.tied) {
    sentences.push(`${top.name} and the runner-up are effectively tied on the current weighting (score ${top.score.toFixed(1)}/100).`);
  } else {
    sentences.push(`Under the current priority weighting, ${top.name} ranks first with a weighted score of ${top.score.toFixed(1)}/100.`);
  }
  sentences.push(`${maxNpvRow.name} has the highest modeled NPV (${fmtUsdM(maxNpvRow.npv)}).`);
  if (minEmRow.lifetimeEmissions === Math.min(...items.map((i) => i.result.lifetimeEmissions)) && items.some((i) => i.result.lifetimeEmissions !== minEmRow.lifetimeEmissions)) {
    sentences.push(`${minEmRow.name} has the lowest estimated operational emissions (${fmtEmissions(minEmRow.lifetimeEmissions)} over the modeled horizon).`);
  } else if (!comparison.notes.some((n) => n.includes('identical modeled operational emissions'))) {
    sentences.push(`${minEmRow.name} has the lowest estimated operational emissions among the compared scenarios (${fmtEmissions(minEmRow.lifetimeEmissions)} over the modeled horizon).`);
  }
  if (bestEff && bestEff.capitalEfficiency !== null && new Set(effRows.map((r) => (r.capitalEfficiency ?? 0).toFixed(4))).size > 1) {
    sentences.push(`${bestEff.name} has the highest capital efficiency (${bestEff.capitalEfficiency.toFixed(2)}× NPV per dollar of capital).`);
  }
  if (top.scenarioId !== maxNpvRow.scenarioId) {
    sentences.push(`The preferred option depends on the weighting of financial value, capital efficiency and emissions: ${top.name} leads on the weighted score even though ${maxNpvRow.name} has the higher standalone NPV.`);
  } else {
    sentences.push(`The preference reflects the current weighting of financial value, capital efficiency and emissions and is not a claim that ${top.name} is universally best.`);
  }

  const text = sentences.join(' ');
  const conditions = describeReversalConditions(comparison, topItem.result);

  const supportingMetrics: Array<{ label: string; value: string }> = comparison.rows.map((r) => ({
    label: r.name,
    value: `Score ${r.score.toFixed(1)}/100 · NPV ${fmtUsdM(r.npv)} · Emissions ${fmtEmissions(r.lifetimeEmissions)} · Cap. eff. ${r.capitalEfficiency === null ? 'n/a' : r.capitalEfficiency.toFixed(2) + '×'}`,
  }));

  return {
    snapshot: {
      preferredScenarioId: top.scenarioId,
      text,
      priorityMode,
      generatedAt: nowIso,
      ranking: sorted.map((r) => ({ scenarioId: r.scenarioId, name: r.name, score: r.score })),
    },
    reason: text,
    supportingMetrics,
    conditions,
    comparison,
  };
}

/** Computes ranking crossings as weights change, so users see what could reverse the recommendation. */
export function describeReversalConditions(comparison: ScenarioComparison, topResult?: ScenarioResult): string[] {
  const conditions: string[] = [];
  const rows = comparison.rows;
  if (rows.length < 2) return ['Add a second scenario to identify what could reverse the ranking.'];
  const sorted = [...rows].sort((a, b) => a.rank - b.rank);
  const top = sorted[0];
  const w = comparison.weights;

  // 1. Pure-emissions view
  const minEm = [...rows].sort((a, b) => a.lifetimeEmissions - b.lifetimeEmissions)[0];
  if (minEm.lifetimeEmissions < top.lifetimeEmissions - 1e-9) {
    conditions.push(`If emissions were the only criterion, ${minEm.name} (${fmtEmissions(minEm.lifetimeEmissions)}) would rank ahead of ${top.name} (${fmtEmissions(top.lifetimeEmissions)}).`);
  }
  // 2. Pure-NPV view
  const maxNpv = [...rows].sort((a, b) => b.npv - a.npv)[0];
  if (maxNpv.scenarioId !== top.scenarioId) {
    conditions.push(`If financial value were the only criterion, ${maxNpv.name} (${fmtUsdM(maxNpv.npv)}) would rank first instead of ${top.name} (${fmtUsdM(top.npv)}).`);
  }
  // 3. Scanning the financial weight for a crossing with the runner-up while keeping the other two weights in proportion.
  const other = (r: ScenarioScoreRow) => w.emissions * r.normalized.emissions + w.capitalEfficiency * r.normalized.capitalEfficiency;
  const otherTotal = w.emissions + w.capitalEfficiency;
  const runnerUp = sorted[1];
  if (otherTotal > 1e-9 && Math.abs(top.score - runnerUp.score) > 1e-9) {
    let crossing: number | null = null;
    for (let f = 0; f <= 1.0001; f += 0.01) {
      const scale = (1 - f) / otherTotal;
      const sTop = 100 * (f * top.normalized.financial + scale * other(top));
      const sRun = 100 * (f * runnerUp.normalized.financial + scale * other(runnerUp));
      if (sRun > sTop) {
        crossing = f;
        break;
      }
    }
    if (crossing !== null && crossing > w.financial) {
      conditions.push(`If the weight on financial value rose above about ${fmtPct(crossing, 0)}, ${runnerUp.name} would overtake ${top.name}.`);
    } else if (crossing !== null && crossing < w.financial) {
      conditions.push(`Reducing the weight on financial value from ${fmtPct(w.financial, 0)} to below about ${fmtPct(crossing, 0)} (reallocating the rest proportionally to emissions and capital efficiency) would move ${runnerUp.name} ahead of ${top.name}.`);
    }
  }
  // 4. Stress caveat for the top scenario
  if (topResult) {
    conditions.push(
      `The ranking assumes scenario assumptions hold. A sustained energy-price decline (for example the −30% stress test) reduces NPV for every scenario — see the Scenario Lab stress tests for the modeled impact on ${top.name}.`,
    );
  }
  conditions.push('All rankings are model outputs under stated assumptions and omit tax, financing, subsidies and decommissioning. They are not investment advice.');
  return conditions;
}

// ---------------------------------------------------------------------------
// Strategy alignment (prototype assessment — NOT an official BP criterion)
// ---------------------------------------------------------------------------

export interface StrategyCandidate {
  id: string;
  name: string;
  assumptions: ScenarioAssumptions;
  result: ScenarioResult;
  /** asset class label used for application-defined reliability and fit profiles */
  assetClass: string;
}

const RELIABILITY_PROFILE: Record<string, number> = {
  'Offshore wind': 74,
  'Onshore wind': 84,
  Solar: 88,
  'Battery storage': 72,
  'Gas generation': 76,
  'Energy infrastructure': 82,
  'Charging infrastructure': 66,
  'Upstream reliability': 80,
  'Refinery efficiency': 84,
  'Flexible infrastructure': 76,
};

const SIMPLIFICATION_FIT: Record<string, number> = {
  'Offshore wind': 50,
  'Onshore wind': 55,
  Solar: 55,
  'Battery storage': 62,
  'Gas generation': 84,
  'Energy infrastructure': 80,
  'Charging infrastructure': 42,
  'Upstream reliability': 95,
  'Refinery efficiency': 92,
  'Flexible infrastructure': 78,
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
function lin(v: number, lo: number, hi: number): number {
  if (hi === lo) return 50;
  return clamp01((v - lo) / (hi - lo)) * 100;
}

export function assessStrategy(candidates: StrategyCandidate[], weights: StrategyWeights): StrategyAssessment[] {
  return candidates.map((c) => {
    const r = c.result;
    const a = c.assumptions;
    const capital = r.capitalRequirement;
    const eff = r.capitalEfficiency;
    const stress = runStressTests(c.id, a);
    const priceStress = stress.find((s) => s.id === 'price-decline');
    const payback = r.paybackPeriodYears;

    const ratios: Array<{ dimension: StrategyDimension; score: number; rationale: string; evidence: string }> = [];

    // Cash generation
    const cashScore = eff === null ? 30 : 0.6 * lin(eff, -0.2, 1.2) + 0.4 * lin(r.totalDiscountedCashFlow / Math.max(1, capital), 0, 2.0);
    ratios.push({
      dimension: 'cashGeneration',
      score: cashScore,
      rationale: eff !== null && eff >= 0 ? 'Positive modeled NPV with operating cash flows exceeding capital on a discounted basis.' : 'Modeled discounted operating cash flows do not recover the capital requirement at the base discount rate.',
      evidence: `NPV ${fmtUsdM(r.npv)}; total discounted operating cash flow ${fmtUsdM(r.totalDiscountedCashFlow)} on capital of ${fmtUsdM(capital)}.`,
    });

    // Capital discipline
    const capexAdjPenalty = lin(Math.max(0, a.capexAdjustment), 0, 0.4);
    const capexScore = 0.6 * lin(eff ?? 0, 0, 1.0) + 0.4 * (100 - capexAdjPenalty);
    ratios.push({
      dimension: 'capitalDiscipline',
      score: capexScore,
      rationale: 'Scores capital efficiency against the modeled capital-cost adjustment (an overrun assumption reduces the score).',
      evidence: `Capital efficiency ${eff === null ? 'n/a' : eff.toFixed(2) + '×'}; capex adjustment ${fmtPct(a.capexAdjustment, 1)}; adjusted capital ${fmtUsdM(capital)}.`,
    });

    // Operational reliability
    const profile = RELIABILITY_PROFILE[c.assetClass] ?? 70;
    const reliabilityScore = clamp01((profile - 12 * a.constructionDelay) / 100) * 100;
    ratios.push({
      dimension: 'operationalReliability',
      score: reliabilityScore,
      rationale: `Application-defined delivery profile for ${c.assetClass} (${profile}/100) reduced by ${a.constructionDelay} year(s) of modeled construction delay.`,
      evidence: `Delay assumption ${a.constructionDelay} year(s); first modeled revenue year ${r.firstRevenueYear ?? 'not reached in horizon'}.`,
    });

    // Balance sheet resilience
    const paybackScore = payback === null ? 15 : lin(18 - payback, 0, 15);
    const npvRecovery = capital > 0 ? lin(r.npv / capital, -1, 1) : 50;
    const stressScore = priceStress ? (priceStress.npv >= 0 ? 100 : lin(priceStress.npv / Math.max(1, capital), -1, 0)) : 50;
    const resilienceScore = 0.55 * paybackScore + 0.2 * npvRecovery + 0.25 * stressScore;
    ratios.push({
      dimension: 'balanceSheetResilience',
      score: resilienceScore,
      rationale: 'Blends payback speed, modeled NPV recovery and the result of a 30% energy-price stress test.',
      evidence: `Payback ${payback === null ? 'not reached within horizon' : payback + ' years'}; price-stress NPV ${priceStress ? fmtUsdM(priceStress.npv) : 'n/a'} (${priceStress ? fmtUsdM(priceStress.deltaNpv, { sign: true }) : 'n/a'} vs base).`,
    });

    // Portfolio simplification (application-defined fit)
    const fit = SIMPLIFICATION_FIT[c.assetClass] ?? 55;
    ratios.push({
      dimension: 'portfolioSimplification',
      score: fit,
      rationale: 'Application-defined fit score for a simplified integrated oil and gas portfolio. This is an EDI prototype judgement, not a BP criterion.',
      evidence: `Asset class: ${c.assetClass}; fit score profile ${fit}/100.`,
    });

    // Shareholder value
    const svScore = 0.7 * lin(eff ?? 0, 0, 1.2) + 0.3 * (r.npv > 0 ? 100 : lin(eff ?? 0, -0.5, 0));
    ratios.push({
      dimension: 'shareholderValue',
      score: svScore,
      rationale: 'Scores modeled value created per dollar of capital at risk.',
      evidence: `NPV ${fmtUsdM(r.npv)} per ${fmtUsdM(capital)} capital (${eff === null ? 'n/a' : eff.toFixed(2) + '×'}).`,
    });

    // Emissions performance
    const intensity = r.lifetimeEmissionsIntensity;
    const unit = a.volumeUnit;
    let emScore: number;
    if (intensity === null) emScore = 50;
    else if (unit === 'MWh') emScore = lin(0.45 - intensity, 0, 0.45);
    else emScore = lin(0.06 - intensity, 0, 0.06);
    ratios.push({
      dimension: 'emissionsPerformance',
      score: emScore,
      rationale: 'Higher score for lower modeled operational emissions intensity per unit of output (operational boundary only).',
      evidence: intensity === null ? 'No modeled output, so intensity is undefined.' : `Lifetime operational emissions ${fmtEmissions(r.lifetimeEmissions)}; intensity ${intensity.toFixed(4)} tCO2e/${unit}.`,
    });

    const scores: StrategyScore[] = ratios.map((x) => ({
      dimension: x.dimension,
      score: x.score,
      weight: weights[x.dimension],
      rationale: x.rationale,
      evidence: x.evidence,
    }));
    const totalWeight = scores.reduce((s, x) => s + Math.max(0, x.weight), 0) || 1;
    const weightedScore = scores.reduce((s, x) => s + x.score * Math.max(0, x.weight), 0) / totalWeight;
    return { optionId: c.id, optionName: c.name, weightedScore, scores };
  });
}

export function dimensionLabel(d: StrategyDimension): string {
  return STRATEGY_DIMENSIONS.find((x) => x.id === d)?.label ?? d;
}

/** Selects the highest-NPV subset of options that fits within the budget (exhaustive for small option sets). */
export function optimizeWithinBudget(
  options: Array<{ id: string; name: string; capital: number; npv: number }>,
  budget: number,
): { ids: string[]; capital: number; npv: number; fits: boolean } {
  if (options.length > 12) return { ids: [], capital: 0, npv: 0, fits: false };
  let best: { ids: string[]; capital: number; npv: number } | null = null;
  const n = options.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    let capital = 0;
    let npv = 0;
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        capital += options[i].capital;
        npv += options[i].npv;
        ids.push(options[i].id);
      }
    }
    if (capital > budget + 1e-9) continue;
    if (!best || npv > best.npv + 1e-9) best = { ids, capital, npv };
  }
  if (!best) return { ids: [], capital: 0, npv: 0, fits: false };
  return { ...best, fits: true };
}
