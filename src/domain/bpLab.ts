// BP-informed Financial Decision Lab. The three options below are ILLUSTRATIVE and
// HYPOTHETICAL: the USD 1 billion discretionary budget and every economic input are
// invented for demonstration. Nothing here is BP internal economics or a BP project.

import type { BpLabOption, BpLabState } from '@/types/models';
import { runScenario, computeSensitivity, type RunOptions } from '@/domain/finance';
import { fmtUsdM } from '@/domain/format';
import { optimizeWithinBudget } from '@/domain/scoring';

export const BP_LAB_DISCLAIMER =
  'Illustrative and hypothetical. The USD 1.0 billion discretionary budget, the three options and all of their economics are invented for this prototype. They are not BP projects, budgets or internal forecasts. Public BP guidance is used only as context.';

export const BP_LAB_VOLUME_UNITS = { A: 'MMboe', B: 'MMbbl', C: 'MWh' } as const;

export function defaultBpLabOptions(): BpLabOption[] {
  return [
    {
      id: 'opt-a',
      name: 'Option A — Upstream reliability improvement',
      shortName: 'A · Upstream reliability',
      description:
        'Hypothetical targeted facility uptime programme lifting operated output by about 1.5 MMboe per year, priced at BP’s published plan assumption of USD 70/boe (2025 real terms).',
      assumptions: {
        startYear: 2027,
        analysisYears: 15,
        discountRate: 0.1,
        initialCapex: 420,
        annualOpex: 22,
        opexInflation: 0.02,
        energyPrice: 70,
        annualOutput: 1.5,
        demandGrowth: 0,
        outputDegradation: 0.01,
        carbonPrice: 45,
        emissionsIntensity: 0.022,
        constructionDelay: 0,
        capexAdjustment: 0,
        volumeUnit: 'MMboe',
      },
      contextNotes: [
        'Volume is modeled in million barrels of oil equivalent (MMboe) with price in USD/boe. Boe is never converted to MWh.',
        'USD 70/boe Brent is BP’s published plan assumption in 2025 real terms; it is a planning assumption, not a market price.',
        'Illustrative emissions intensity of 0.022 tCO2e/boe (operational only).',
      ],
    },
    {
      id: 'opt-b',
      name: 'Option B — Refinery efficiency improvement',
      shortName: 'B · Refinery efficiency',
      description:
        'Hypothetical refinery debottlenecking programme capturing an incremental 6.5 million barrels per year at BP’s published plan refining indicator margin of USD 15/bbl (2025 real terms).',
      assumptions: {
        startYear: 2027,
        analysisYears: 15,
        discountRate: 0.1,
        initialCapex: 380,
        annualOpex: 18,
        opexInflation: 0.02,
        energyPrice: 15,
        annualOutput: 6.5,
        demandGrowth: 0,
        outputDegradation: 0.005,
        carbonPrice: 45,
        emissionsIntensity: 0.018,
        constructionDelay: 0,
        capexAdjustment: 0,
        volumeUnit: 'MMbbl',
      },
      contextNotes: [
        'Volume is modeled in million barrels (MMbbl) with margin capture in USD/bbl. Refining margin is not an energy price.',
        'USD 15/bbl refining indicator margin is BP’s published plan assumption in 2025 real terms.',
        'Illustrative emissions intensity of 0.018 tCO2e/bbl (operational only).',
      ],
    },
    {
      id: 'opt-c',
      name: 'Option C — Flexible energy infrastructure investment',
      shortName: 'C · Flexible infrastructure',
      description:
        'Hypothetical flexible grid-scale infrastructure asset delivering about 600 GWh per year at a user-editable spread of USD 105/MWh with lower capital intensity than the hydrocarbon options.',
      assumptions: {
        startYear: 2027,
        analysisYears: 15,
        discountRate: 0.1,
        initialCapex: 260,
        annualOpex: 12,
        opexInflation: 0.02,
        energyPrice: 105,
        annualOutput: 600_000,
        demandGrowth: 0.015,
        outputDegradation: 0.005,
        carbonPrice: 45,
        emissionsIntensity: 0.012,
        constructionDelay: 0,
        capexAdjustment: 0,
        volumeUnit: 'MWh',
      },
      contextNotes: [
        'Volume is modeled in MWh with revenue in USD/MWh. Levelized cost is not calculated for a flexible infrastructure asset.',
        'The USD 105/MWh spread assumption is hypothetical and is not a market observation.',
        'Illustrative emissions intensity of 0.012 tCO2e/MWh (operational only).',
      ],
    },
  ];
}

export function defaultBpLabState(): BpLabState {
  const options = defaultBpLabOptions();
  return {
    budget: 1000,
    options,
    selectedOptionIds: options.map((o) => o.id),
    priorityWeights: { financial: 50, emissions: 20, capitalEfficiency: 30 },
    priorityMode: 'financial',
  };
}

function runOpts(_o: BpLabOption): RunOptions {
  // Levelized cost is not meaningful for these multi-asset hydrocarbon / infrastructure options.
  return { levelizedCostEligible: false };
}

export interface BpLabRow {
  option: BpLabOption;
  result: ReturnType<typeof runScenario>;
  included: boolean;
  sensitivity: ReturnType<typeof computeSensitivity>;
  npvPerMillion: number | null;
}

export interface BpLabEvaluation {
  rows: BpLabRow[];
  selectedRows: BpLabRow[];
  totalCapital: number;
  budget: number;
  utilization: number;
  overBudget: boolean;
  remaining: number;
  totalNpv: number;
  blendedCapitalEfficiency: number | null;
  bestCombo: { ids: string[]; capital: number; npv: number; fits: boolean };
  bestComboNames: string[];
  groupFrameComparison: string;
}

export function evaluateBpLab(state: BpLabState): BpLabEvaluation {
  const rows: BpLabRow[] = state.options.map((option) => {
    const result = runScenario(`${option.id}-${option.assumptions.startYear}`, option.assumptions, runOpts(option));
    return {
      option,
      result,
      included: state.selectedOptionIds.includes(option.id),
      sensitivity: computeSensitivity(option.id, option.assumptions, runOpts(option)),
      npvPerMillion: result.npv / Math.max(1, result.capitalRequirement),
    };
  });
  const selectedRows = rows.filter((r) => r.included);
  const totalCapital = selectedRows.reduce((s, r) => s + r.result.capitalRequirement, 0);
  const totalNpv = selectedRows.reduce((s, r) => s + r.result.npv, 0);
  const budget = state.budget;
  const bestCombo = optimizeWithinBudget(
    rows.map((r) => ({ id: r.option.id, name: r.option.name, capital: r.result.capitalRequirement, npv: r.result.npv })),
    budget,
  );
  const bestComboNames = bestCombo.ids.map((id) => rows.find((r) => r.option.id === id)?.option.shortName ?? id);
  return {
    rows,
    selectedRows,
    totalCapital,
    budget,
    utilization: budget > 0 ? totalCapital / budget : 0,
    overBudget: totalCapital > budget + 1e-9,
    remaining: budget - totalCapital,
    totalNpv,
    blendedCapitalEfficiency: totalCapital > 0 ? totalNpv / totalCapital : null,
    bestCombo,
    bestComboNames,
    groupFrameComparison:
      'For context only: BP’s published 2027–2030 capital expenditure frame is USD 13–15 billion per year across the whole group. It is not a discretionary budget and none of it is implied to be available for these hypothetical options. Do not infer individual project returns from group-level financial results.',
  };
}

export function bpLabSummaryLine(e: BpLabEvaluation): string {
  if (e.selectedRows.length === 0) return 'No options selected. Select at least one hypothetical option to evaluate the portfolio.';
  return `${e.selectedRows.length} of ${e.rows.length} hypothetical options selected: ${fmtUsdM(e.totalCapital)} capital requirement against a ${fmtUsdM(e.budget)} hypothetical budget (${Math.round(e.utilization * 100)}% utilised)${e.overBudget ? ' — over budget' : ''}. Combined modeled NPV ${fmtUsdM(e.totalNpv)}.`;
}
