import { describe, expect, it } from 'vitest';
import { BP_LAB_DISCLAIMER, bpLabSummaryLine, defaultBpLabOptions, defaultBpLabState, evaluateBpLab } from '@/domain/bpLab';

describe('BP Financial Decision Lab — defaults', () => {
  it('starts with a USD 1bn hypothetical budget, three options all selected, and explicit weights', () => {
    const s = defaultBpLabState();
    expect(s.budget).toBe(1000);
    expect(s.options).toHaveLength(3);
    expect(s.options.map((o) => o.id)).toEqual(['opt-a', 'opt-b', 'opt-c']);
    expect(s.selectedOptionIds).toEqual(['opt-a', 'opt-b', 'opt-c']);
    expect(s.priorityWeights).toEqual({ financial: 50, emissions: 20, capitalEfficiency: 30 });
    expect(s.priorityMode).toBe('financial');
  });

  it('labels the lab as illustrative and hypothetical, not BP economics', () => {
    expect(BP_LAB_DISCLAIMER).toMatch(/Illustrative and hypothetical/i);
    expect(BP_LAB_DISCLAIMER).toMatch(/not BP projects/i);
    const opts = defaultBpLabOptions();
    expect(opts.map((o) => o.assumptions.volumeUnit)).toEqual(['MMboe', 'MMbbl', 'MWh']);
    expect(opts[0].assumptions.energyPrice).toBe(70);
    expect(opts[1].assumptions.energyPrice).toBe(15);
    expect(opts[2].assumptions.energyPrice).toBe(105);
    for (const o of opts) {
      expect(o.description).toMatch(/Hypothetical/i);
      expect(o.contextNotes.length).toBeGreaterThan(0);
    }
  });
});

describe('evaluateBpLab', () => {
  it('evaluates every option deterministically with payback, cash flows and six sensitivities', () => {
    const s = defaultBpLabState();
    const a = evaluateBpLab(s);
    const b = evaluateBpLab(s);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.rows).toHaveLength(3);
    for (const row of a.rows) {
      expect(row.result.years.length).toBe(16);
      expect(Number.isFinite(row.result.npv)).toBe(true);
      expect(row.sensitivity).toHaveLength(6);
      expect(row.npvPerMillion).toBeCloseTo(row.result.npv / Math.max(1, row.result.capitalRequirement), 9);
      expect(row.result.levelizedCost).toBeNull();
    }
  });

  it('sums selected capital and NPV, flags the default selection as over budget', () => {
    const e = evaluateBpLab(defaultBpLabState());
    const totalCapital = e.rows.reduce((s, r) => s + r.result.capitalRequirement, 0);
    const totalNpv = e.rows.reduce((s, r) => s + r.result.npv, 0);
    expect(e.totalCapital).toBeCloseTo(totalCapital, 9);
    expect(e.totalCapital).toBe(1060);
    expect(e.budget).toBe(1000);
    expect(e.utilization).toBeCloseTo(1.06, 9);
    expect(e.overBudget).toBe(true);
    expect(e.remaining).toBeCloseTo(-60, 9);
    expect(e.totalNpv).toBeCloseTo(totalNpv, 9);
    expect(e.blendedCapitalEfficiency).toBeCloseTo(totalNpv / totalCapital, 9);
    expect(bpLabSummaryLine(e)).toMatch(/over budget/i);
    expect(bpLabSummaryLine(e)).toMatch(/106% utilised/);
  });

  it('recommends the highest-NPV combination that fits the budget, checked against brute force', () => {
    const e = evaluateBpLab(defaultBpLabState());
    expect(e.bestCombo.fits).toBe(true);
    expect(e.bestCombo.capital).toBeLessThanOrEqual(1000 + 1e-9);
    expect(e.bestCombo.ids.length).toBeGreaterThan(0);
    // Exhaustive reference over 2^3 - 1 subsets.
    const rows = e.rows;
    let bestNpv = -Infinity;
    for (let mask = 1; mask < 8; mask++) {
      let cap = 0;
      let npv = 0;
      rows.forEach((r, i) => {
        if (mask & (1 << i)) {
          cap += r.result.capitalRequirement;
          npv += r.result.npv;
        }
      });
      if (cap <= 1000 + 1e-9) bestNpv = Math.max(bestNpv, npv);
    }
    expect(e.bestCombo.npv).toBeCloseTo(bestNpv, 6);
    expect(e.bestComboNames).toHaveLength(e.bestCombo.ids.length);
  });

  it('excludes deselected options from totals but keeps them in the best-combination search', () => {
    const s = defaultBpLabState();
    s.selectedOptionIds = ['opt-a', 'opt-b'];
    const e = evaluateBpLab(s);
    expect(e.selectedRows.map((r) => r.option.id)).toEqual(['opt-a', 'opt-b']);
    expect(e.totalCapital).toBe(800);
    expect(e.utilization).toBeCloseTo(0.8, 9);
    expect(e.overBudget).toBe(false);
    expect(e.remaining).toBe(200);
    expect(e.rows).toHaveLength(3);
    expect(bpLabSummaryLine(e)).not.toMatch(/over budget/i);
  });

  it('reports no capital efficiency and an explicit message when nothing is selected', () => {
    const s = defaultBpLabState();
    s.selectedOptionIds = [];
    const e = evaluateBpLab(s);
    expect(e.totalCapital).toBe(0);
    expect(e.totalNpv).toBe(0);
    expect(e.blendedCapitalEfficiency).toBeNull();
    expect(bpLabSummaryLine(e)).toMatch(/No options selected/i);
  });

  it('is deterministic and directionally correct when an assumption is edited', () => {
    const s = defaultBpLabState();
    const before = evaluateBpLab(s).rows[0].result;
    const edited = defaultBpLabState();
    const optA = edited.options.find((o) => o.id === 'opt-a')!;
    optA.assumptions.energyPrice = 90;
    const after = evaluateBpLab(edited).rows[0].result;
    expect(after.npv).toBeGreaterThan(before.npv);
    expect(after.years[1].revenue).toBeCloseTo(1.5 * 90, 6);
    expect(after.years[1].revenue).toBeGreaterThan(before.years[1].revenue);
    // Unedited options are unaffected.
    const originalB = evaluateBpLab(defaultBpLabState()).rows[1].result.npv;
    expect(evaluateBpLab(edited).rows[1].result.npv).toBeCloseTo(originalB, 9);
    // Editing the same value twice gives the same result.
    expect(evaluateBpLab(edited).rows[0].result.npv).toBe(after.npv);
  });

  it('clears the over-budget flag when the hypothetical budget is raised above total capital', () => {
    const s = defaultBpLabState();
    s.budget = 1100;
    const e = evaluateBpLab(s);
    expect(e.overBudget).toBe(false);
    expect(e.remaining).toBeCloseTo(40, 9);
    expect(e.bestCombo.ids).toEqual(['opt-a', 'opt-b', 'opt-c']);
    expect(e.bestCombo.capital).toBe(1060);
  });

  it('keeps the published capex frame strictly as context, not as a budget', () => {
    const e = evaluateBpLab(defaultBpLabState());
    expect(e.groupFrameComparison).toMatch(/USD 13–15 billion/);
    expect(e.groupFrameComparison).toMatch(/not a discretionary budget/i);
    expect(e.groupFrameComparison).toMatch(/For context only/i);
  });
});
