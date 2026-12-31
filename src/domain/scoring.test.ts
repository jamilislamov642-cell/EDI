import { describe, expect, it } from 'vitest';
import type { ScenarioResult } from '@/types/models';
import {
  buildRecommendation,
  compareScenarios,
  describeReversalConditions,
  normalizeWeights,
  optimizeWithinBudget,
  PRIORITY_PRESETS,
  type CompareItem,
} from '@/domain/scoring';

function res(partial: { npv: number; lifetimeEmissions: number; capitalEfficiency: number | null; capitalRequirement?: number }): ScenarioResult {
  return {
    npv: partial.npv,
    lifetimeEmissions: partial.lifetimeEmissions,
    capitalEfficiency: partial.capitalEfficiency,
    capitalRequirement: partial.capitalRequirement ?? 100,
  } as unknown as ScenarioResult;
}

const items: CompareItem[] = [
  { scenarioId: 's1', name: 'Alpha', result: res({ npv: 500, lifetimeEmissions: 1_500_000, capitalEfficiency: 2.0, capitalRequirement: 250 }) },
  { scenarioId: 's2', name: 'Bravo', result: res({ npv: 400, lifetimeEmissions: 500_000, capitalEfficiency: 4.0, capitalRequirement: 100 }) },
  { scenarioId: 's3', name: 'Charlie', result: res({ npv: 300, lifetimeEmissions: 2_000_000, capitalEfficiency: 1.5, capitalRequirement: 200 }) },
];

describe('priority weights', () => {
  it('normalizes weights to sum to 1', () => {
    const w = normalizeWeights({ financial: 2, emissions: 1, capitalEfficiency: 1 });
    expect(w.financial).toBeCloseTo(0.5, 12);
    expect(w.emissions).toBeCloseTo(0.25, 12);
    expect(w.capitalEfficiency).toBeCloseTo(0.25, 12);
  });

  it('clamps negative weights and falls back to equal weights when nothing positive remains', () => {
    expect(normalizeWeights({ financial: -5, emissions: 1, capitalEfficiency: 1 })).toEqual({ financial: 0, emissions: 0.5, capitalEfficiency: 0.5 });
    expect(normalizeWeights({ financial: 0, emissions: 0, capitalEfficiency: 0 })).toEqual({ financial: 1, emissions: 1, capitalEfficiency: 1 });
    expect(normalizeWeights({ financial: -1, emissions: -2, capitalEfficiency: -3 })).toEqual({ financial: 1, emissions: 1, capitalEfficiency: 1 });
  });

  it('exposes four named priority presets with positive weights', () => {
    expect(Object.keys(PRIORITY_PRESETS).sort()).toEqual(['balanced', 'capital-efficiency', 'emissions', 'financial']);
    for (const p of Object.values(PRIORITY_PRESETS)) {
      const total = p.weights.financial + p.weights.emissions + p.weights.capitalEfficiency;
      expect(total).toBeGreaterThan(0);
    }
  });
});

describe('compareScenarios', () => {
  it('ranks by NPV when financial value is the only criterion', () => {
    const c = compareScenarios(items, { financial: 1, emissions: 0, capitalEfficiency: 0 });
    expect(c.preferredScenarioId).toBe('s1');
    expect(c.rows.filter((r) => r.rank === 1)[0].scenarioId).toBe('s1');
    expect(c.bestBy).toEqual({ financial: 's1', emissions: 's2', capitalEfficiency: 's2' });
    const s1 = c.rows.find((r) => r.scenarioId === 's1')!;
    expect(s1.score).toBeCloseTo(100, 9);
    expect(s1.isBestOverall).toBe(true);
    expect(s1.best.financial).toBe(true);
    expect(s1.normalized.financial).toBe(1);
    expect(s1.normalized.emissions).toBeCloseTo(1 / 3, 12);
    expect(s1.normalized.capitalEfficiency).toBeCloseTo(0.2, 12);
  });

  it('ranks by lowest emissions when emissions is the only criterion', () => {
    const c = compareScenarios(items, { financial: 0, emissions: 1, capitalEfficiency: 0 });
    expect(c.preferredScenarioId).toBe('s2');
    expect(c.rows.find((r) => r.scenarioId === 's2')!.score).toBeCloseTo(100, 9);
    expect(c.rows.find((r) => r.scenarioId === 's3')!.normalized.emissions).toBe(0);
  });

  it('ranks by capital efficiency when efficiency is the only criterion', () => {
    const c = compareScenarios(items, { financial: 0, emissions: 0, capitalEfficiency: 1 });
    expect(c.preferredScenarioId).toBe('s2');
    expect(c.rows.find((r) => r.scenarioId === 's1')!.normalized.capitalEfficiency).toBeCloseTo(0.2, 12);
  });

  it('combines normalized metrics with weights and the score equals the sum of contributions', () => {
    const c = compareScenarios(items, { financial: 1, emissions: 1, capitalEfficiency: 1 });
    expect(c.preferredScenarioId).toBe('s2');
    expect(c.weights.financial).toBeCloseTo(1 / 3, 12);
    expect(c.totalWeight).toBe(3);
    for (const row of c.rows) {
      expect(row.breakdown).toHaveLength(3);
      const sum = row.breakdown.reduce((s, b) => s + b.contribution, 0);
      expect(row.score).toBeCloseTo(sum, 9);
      expect(row.score).toBeGreaterThanOrEqual(0);
      expect(row.score).toBeLessThanOrEqual(100);
      for (const b of row.breakdown) {
        expect(typeof b.rawValue).toBe('string');
        expect(b.rawValue.length).toBeGreaterThan(0);
      }
    }
    const s2 = c.rows.find((r) => r.scenarioId === 's2')!;
    expect(s2.score).toBeCloseTo(83.3333, 3);
    expect(c.rows.map((r) => r.rank).sort()).toEqual([1, 2, 3]);
  });

  it('flags a tie when the top two weighted scores are within 0.05 points', () => {
    const twin = [...items, ...items.map((i) => ({ ...i, scenarioId: `${i.scenarioId}-x`, name: `${i.name} copy` }))];
    const c = compareScenarios(twin, { financial: 1, emissions: 1, capitalEfficiency: 1 });
    expect(c.rows).toHaveLength(6);
    expect(c.tied).toBe(true);
    const sorted = [...c.rows].sort((a, b) => a.rank - b.rank);
    expect(Math.abs(sorted[0].score - sorted[1].score)).toBeLessThan(0.05);
  });

  it('notes when every compared scenario has identical NPV, emissions and capital efficiency', () => {
    const same = res({ npv: 100, lifetimeEmissions: 10, capitalEfficiency: 2 });
    const c = compareScenarios(
      [
        { scenarioId: 'a', name: 'A', result: same },
        { scenarioId: 'b', name: 'B', result: same },
      ],
      { financial: 1, emissions: 1, capitalEfficiency: 1 },
    );
    expect(c.tied).toBe(true);
    expect(c.notes.some((n) => /identical modeled NPV/i.test(n))).toBe(true);
    expect(c.notes.some((n) => /identical modeled operational emissions/i.test(n))).toBe(true);
    expect(c.notes.some((n) => /identical capital efficiency/i.test(n))).toBe(true);
  });

  it('treats a null capital efficiency as zero and notes identical metrics', () => {
    const zeroCap: CompareItem[] = [
      { scenarioId: 'a', name: 'A', result: res({ npv: 100, lifetimeEmissions: 10, capitalEfficiency: null }) },
      { scenarioId: 'b', name: 'B', result: res({ npv: 100, lifetimeEmissions: 10, capitalEfficiency: null }) },
    ];
    const c = compareScenarios(zeroCap, { financial: 1, emissions: 1, capitalEfficiency: 1 });
    expect(c.notes.some((n) => /identical capital efficiency/i.test(n))).toBe(true);
    for (const r of c.rows) expect(r.normalized.capitalEfficiency).toBe(0.5);
    expect(c.tied).toBe(true);
  });

  it('handles an empty selection with a helpful note', () => {
    const c = compareScenarios([], { financial: 1, emissions: 1, capitalEfficiency: 1 });
    expect(c.rows).toEqual([]);
    expect(c.preferredScenarioId).toBeNull();
    expect(c.bestBy).toEqual({ financial: null, emissions: null, capitalEfficiency: null });
    expect(c.notes[0]).toMatch(/at least two scenarios/i);
  });
});

describe('buildRecommendation', () => {
  const NOW = '2026-12-28T09:00:00.000Z';

  it('produces a snapshot with ranking, reason, metrics and reversal conditions', () => {
    const rec = buildRecommendation(items, { financial: 1, emissions: 1, capitalEfficiency: 1 }, 'balanced', NOW);
    expect(rec.snapshot.preferredScenarioId).toBe('s2');
    expect(rec.snapshot.generatedAt).toBe(NOW);
    expect(rec.snapshot.priorityMode).toBe('balanced');
    expect(rec.snapshot.ranking.map((r) => r.scenarioId)).toEqual(['s2', 's1', 's3']);
    expect(rec.reason).toContain('Bravo');
    expect(rec.reason).toMatch(/weighted score/i);
    expect(rec.supportingMetrics).toHaveLength(3);
    expect(rec.supportingMetrics[0].value).toMatch(/NPV/);
    expect(rec.conditions.length).toBeGreaterThan(0);
    // Bravo does not have the highest NPV, so the recommendation must say the preference depends on weighting.
    expect(rec.reason).toMatch(/depends on the weighting/i);
  });

  it('falls back to the provided empty text when no scenarios are linked', () => {
    const rec = buildRecommendation([], { financial: 1, emissions: 1, capitalEfficiency: 1 }, 'financial', NOW, 'Nothing linked.');
    expect(rec.snapshot.preferredScenarioId).toBeNull();
    expect(rec.snapshot.ranking).toEqual([]);
    expect(rec.reason).toBe('Nothing linked.');
    expect(rec.conditions).toEqual([]);
  });

  it('handles a single linked scenario without claiming comparison', () => {
    const rec = buildRecommendation([items[0]], { financial: 1, emissions: 0, capitalEfficiency: 0 }, 'financial', NOW);
    expect(rec.snapshot.preferredScenarioId).toBe('s1');
    expect(rec.reason).toMatch(/only scenario linked/i);
    expect(rec.conditions[0]).toMatch(/second scenario/i);
  });
});

describe('describeReversalConditions', () => {
  it('identifies a different NPV leader and the weight change that would reverse the ranking', () => {
    const c = compareScenarios(items, { financial: 1, emissions: 1, capitalEfficiency: 1 });
    expect(c.preferredScenarioId).toBe('s2');
    const conditions = describeReversalConditions(c);
    // Bravo is already the lowest-emissions option, so only the financial view reverses it.
    expect(conditions.some((x) => /financial value were the only criterion/i.test(x) && /Alpha/.test(x) && /Bravo/.test(x))).toBe(true);
    expect(conditions.some((x) => /emissions were the only criterion/i.test(x))).toBe(false);
    expect(conditions.some((x) => /weight on financial value rose above about \d+%/i.test(x) && /Alpha/.test(x))).toBe(true);
  });

  it('identifies the emissions leader as a reversal when the preferred scenario is the NPV leader', () => {
    const c = compareScenarios(items, { financial: 1, emissions: 0, capitalEfficiency: 0 });
    expect(c.preferredScenarioId).toBe('s1');
    const conditions = describeReversalConditions(c);
    expect(conditions.some((x) => /emissions were the only criterion/i.test(x) && /Bravo/.test(x) && /Alpha/.test(x))).toBe(true);
    expect(conditions.some((x) => /financial value were the only criterion/i.test(x))).toBe(false);
  });

  it('does not invent reversal conditions for a single scenario', () => {
    const c = compareScenarios([items[0]], { financial: 1, emissions: 1, capitalEfficiency: 1 });
    expect(describeReversalConditions(c)).toEqual(['Add a second scenario to identify what could reverse the ranking.']);
  });
});

describe('optimizeWithinBudget', () => {
  const opts = [
    { id: 'a', name: 'A', capital: 600, npv: 100 },
    { id: 'b', name: 'B', capital: 300, npv: 60 },
    { id: 'c', name: 'C', capital: 200, npv: 50 },
  ];

  it('selects the highest-NPV subset that fits within the budget', () => {
    const best = optimizeWithinBudget(opts, 1000);
    expect(best.fits).toBe(true);
    expect(best.ids).toEqual(['a', 'b']);
    expect(best.capital).toBe(900);
    expect(best.npv).toBe(160);
    expect(best.capital).toBeLessThanOrEqual(1000);
  });

  it('takes every option when the budget covers them all', () => {
    const best = optimizeWithinBudget(opts, 2000);
    expect(best.ids).toEqual(['a', 'b', 'c']);
    expect(best.npv).toBe(210);
  });

  it('reports no feasible combination when nothing fits', () => {
    const best = optimizeWithinBudget(opts, 100);
    expect(best).toEqual({ ids: [], capital: 0, npv: 0, fits: false });
  });
});
