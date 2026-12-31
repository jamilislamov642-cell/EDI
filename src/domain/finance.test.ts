import { describe, expect, it } from 'vitest';
import { CALCULATION_VERSION, METHODOLOGY, OMITTED_FACTORS, computeSensitivity, runScenario, runStressTests } from '@/domain/finance';
import type { ScenarioAssumptions } from '@/types/models';

function base(overrides: Partial<ScenarioAssumptions> = {}): ScenarioAssumptions {
  return {
    volumeUnit: 'MWh',
    startYear: 2027,
    analysisYears: 5,
    discountRate: 0.1,
    constructionDelay: 0,
    initialCapex: 100,
    capexAdjustment: 0,
    annualOpex: 10,
    opexInflation: 0,
    energyPrice: 50,
    annualOutput: 1_000_000,
    demandGrowth: 0,
    outputDegradation: 0,
    carbonPrice: 0,
    emissionsIntensity: 0.1,
    ...overrides,
  };
}

const annuity = (r: number, n: number) => (1 - Math.pow(1 + r, -n)) / r;

describe('financial engine — NPV and cash flows', () => {
  it('computes NPV as the sum of discounted cash flows including year-0 capital', () => {
    const r = runScenario('t-npv', base());
    expect(r.npv).toBeCloseTo(40 * annuity(0.1, 5) - 100, 6);
    expect(r.totalDiscountedCashFlow).toBeCloseTo(40 * annuity(0.1, 5), 6);
    expect(r.totalDiscountedCashFlow - r.capitalRequirement).toBeCloseTo(r.npv, 9);
    expect(r.years).toHaveLength(6);
    expect(r.years[0].netCashFlow).toBe(-100);
    expect(r.years[1].netCashFlow).toBeCloseTo(40, 9);
  });

  it('produces identical results for identical inputs (deterministic)', () => {
    const a = runScenario('t-det', base({ demandGrowth: 0.03, outputDegradation: 0.01, opexInflation: 0.02 }));
    const b = runScenario('t-det', base({ demandGrowth: 0.03, outputDegradation: 0.01, opexInflation: 0.02 }));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.calculationVersion).toBe(CALCULATION_VERSION);
  });

  it('computes payback as the first year cumulative undiscounted cash flow turns non-negative', () => {
    const r = runScenario('t-payback', base());
    expect(r.cumulativeCashFlows.slice(0, 5).map((v) => Math.round(v))).toEqual([-100, -60, -20, 20, 60]);
    expect(r.paybackPeriodYears).toBe(3);
    expect(r.paybackYear).toBe(2030);
    expect(r.firstRevenueYear).toBe(2028);
  });

  it('reports "not reached" payback when cash flows never recover the capital', () => {
    const r = runScenario('t-nopayback', base({ energyPrice: 10 }));
    // Revenue 10, opex 10 => zero net cash flow; capital never recovered.
    expect(r.paybackYear).toBeNull();
    expect(r.paybackPeriodYears).toBeNull();
    expect(r.npv).toBeCloseTo(-100, 9);
  });

  it('treats construction delay as zero-cash-flow years while capital stays at year 0', () => {
    const r = runScenario('t-delay', base({ constructionDelay: 2 }));
    expect(r.years[1].netCashFlow).toBe(0);
    expect(r.years[2].netCashFlow).toBe(0);
    expect(r.years[1].operatingYear).toBeNull();
    expect(r.years[3].netCashFlow).toBeCloseTo(40, 9);
    expect(r.years[3].operatingYear).toBe(1);
    expect(r.firstRevenueYear).toBe(2030);
    const expected = 40 * (Math.pow(1.1, -3) + Math.pow(1.1, -4) + Math.pow(1.1, -5)) - 100;
    expect(r.npv).toBeCloseTo(expected, 6);
  });

  it('has no operating years when the delay covers the whole horizon', () => {
    const r = runScenario('t-alldelay', base({ constructionDelay: 5 }));
    expect(r.npv).toBeCloseTo(-100, 9);
    expect(r.lifetimeOutput).toBe(0);
    expect(r.firstRevenueYear).toBeNull();
    expect(r.lifetimeEmissionsIntensity).toBeNull();
  });

  it('applies volume growth and degradation multiplicatively per operating year', () => {
    const r = runScenario('t-vol', base({ demandGrowth: 0.05, outputDegradation: 0.02 }));
    const expectedK2 = 1_000_000 * 1.05 * 0.98;
    expect(r.years[2].output).toBeCloseTo(expectedK2, 6);
    expect(r.years[2].revenue).toBeCloseTo(expectedK2 * 50 / 1e6, 9);
  });

  it('applies opex inflation from operating year 1', () => {
    const r = runScenario('t-infl', base({ opexInflation: 0.02 }));
    expect(r.years[1].opex).toBeCloseTo(10, 9);
    expect(r.years[2].opex).toBeCloseTo(10.2, 9);
    expect(r.years[3].opex).toBeCloseTo(10.404, 9);
  });

  it('applies the capex adjustment to the year-0 capital requirement', () => {
    const r = runScenario('t-capex', base({ capexAdjustment: 0.25 }));
    expect(r.capitalRequirement).toBeCloseTo(125, 9);
    expect(r.years[0].netCashFlow).toBeCloseTo(-125, 9);
    expect(r.npv).toBeCloseTo(40 * annuity(0.1, 5) - 125, 6);
    expect(r.capitalEfficiency).toBeCloseTo(r.npv / 125, 9);
  });

  it('converts volume units correctly: MWh to millions, MMboe and MMbbl at parity', () => {
    const mwh = runScenario('t-mwh', base({ energyPrice: 70 }));
    expect(mwh.years[1].revenue).toBeCloseTo(70, 9);
    const boe = runScenario('t-boe', base({ volumeUnit: 'MMboe', annualOutput: 1, energyPrice: 70 }));
    expect(boe.years[1].revenue).toBeCloseTo(70, 9);
    const bbl = runScenario('t-bbl', base({ volumeUnit: 'MMbbl', annualOutput: 2, energyPrice: 70 }));
    expect(bbl.years[1].revenue).toBeCloseTo(140, 9);
  });

  it('computes emissions and carbon cost as output × intensity × price', () => {
    const r = runScenario('t-carbon', base({ emissionsIntensity: 0.5, carbonPrice: 60 }));
    expect(r.years[1].emissions).toBeCloseTo(500_000, 6);
    expect(r.years[1].carbonCost).toBeCloseTo(30, 9);
    expect(r.years[1].netCashFlow).toBeCloseTo(50 - 10 - 30, 9);
    expect(r.lifetimeEmissions).toBeCloseTo(2_500_000, 6);
    expect(r.lifetimeEmissionsIntensity).toBeCloseTo(0.5, 9);
  });

  it('computes levelized cost only when the asset is eligible and output is positive', () => {
    const r = runScenario('t-lcoe', base(), { levelizedCostEligible: true });
    const expected = (100 + 10 * annuity(0.1, 5)) / (1_000_000 * annuity(0.1, 5));
    expect(r.levelizedCost).toBeCloseTo(expected, 9);
    expect(runScenario('t-lcoe-no', base(), { levelizedCostEligible: false }).levelizedCost).toBeNull();
    expect(runScenario('t-lcoe-zero', base({ annualOutput: 0 }), { levelizedCostEligible: true }).levelizedCost).toBeNull();
  });

  it('never returns NaN or Infinity for extreme but valid inputs', () => {
    const wild = runScenario('t-wild', base({ analysisYears: 40, discountRate: 0.3, demandGrowth: 0.2, outputDegradation: 0.3, opexInflation: 0.3 }));
    expect(Number.isFinite(wild.npv)).toBe(true);
    expect(Number.isFinite(wild.lifetimeOutput)).toBe(true);
    expect(Number.isFinite(wild.lifetimeEmissions)).toBe(true);
  });

  it('handles a zero-capital project without dividing by zero', () => {
    const r = runScenario('t-zero', base({ initialCapex: 0 }));
    expect(r.capitalRequirement).toBe(0);
    expect(r.capitalEfficiency).toBeNull();
    expect(r.npv).toBeCloseTo(40 * annuity(0.1, 5), 6);
    expect(r.paybackPeriodYears).toBe(0);
  });

  it('higher discount rates always reduce NPV for positive cash flows', () => {
    const low = runScenario('t-d', base({ discountRate: 0.05 })).npv;
    const mid = runScenario('t-d', base({ discountRate: 0.1 })).npv;
    const high = runScenario('t-d', base({ discountRate: 0.2 })).npv;
    expect(low).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(high);
  });
});

describe('financial engine — sensitivity and stress tests', () => {
  it('returns one-at-a-time sensitivities ordered by swing with the base NPV replicating', () => {
    const a = base({ carbonPrice: 40 });
    const rows = computeSensitivity('t-sens', a);
    expect(rows).toHaveLength(6);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1].swing).toBeGreaterThanOrEqual(rows[i].swing);
    }
    const price = rows.find((r) => r.inputKey === 'energyPrice')!;
    expect(price.npvAtMinus20).toBeLessThan(price.npvAtMinus10);
    expect(price.npvAtMinus10).toBeLessThan(price.npvAtPlus10);
    expect(price.npvAtPlus10).toBeLessThan(price.npvAtPlus20);
    // Recompute one point independently: energy price +10% => price 55
    expect(price.npvAtPlus10).toBeCloseTo(runScenario('t-sens', { ...a, energyPrice: 55 }).npv, 9);
  });

  it('discount-rate sensitivity scales the rate relatively and floors it at zero', () => {
    const rows = computeSensitivity('t-sens-rate', base({ discountRate: 0 }));
    const rate = rows.find((r) => r.inputKey === 'discountRate')!;
    expect(rate.swing).toBeCloseTo(0, 9);
    const positive = computeSensitivity('t-sens-rate2', base({ discountRate: 0.1 })).find((r) => r.inputKey === 'discountRate')!;
    expect(positive.npvAtPlus20).toBeCloseTo(runScenario('t-sens-rate2', base({ discountRate: 0.12 })).npv, 9);
  });

  it('stress tests are deterministic and the price decline lowers NPV', () => {
    const baseRun = runScenario('t-stress', base());
    const stress = runStressTests('t-stress', base());
    expect(stress.length).toBeGreaterThanOrEqual(4);
    const decline = stress.find((s) => s.id === 'price-decline')!;
    expect(decline.npv).toBeLessThan(baseRun.npv);
    expect(stress).toEqual(runStressTests('t-stress', base()));
  });

  it('documents omitted factors and methodology', () => {
    expect(OMITTED_FACTORS.join(' ').toLowerCase()).toMatch(/tax/);
    expect(METHODOLOGY.npv).toMatch(/NPV/);
    expect(METHODOLOGY.emissions).toMatch(/Scope 3/);
  });
});
