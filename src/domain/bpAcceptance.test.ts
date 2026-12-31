// Section 53 — real-data acceptance tests.
// These 20 tests pin the verified public BP dataset to figures traceable to the
// loaded snapshot (FY 2025 Annual Report, Q3 2026 results, 15 Dec 2026 strategy
// update, guidance and ESG datasheet) and assert that nothing is fabricated.

import { describe, expect, it } from 'vitest';
import {
  FACTS,
  MARKET_INDICATORS,
  PASSAGES,
  PUBLIC_ASSETS,
  RETRIEVED_AT,
  SNAPSHOT_DATE,
  SOURCES,
  VERIFIED_FACTS,
  computeCagr,
  computeChange,
  factNumber,
  findFact,
  provenanceOfFact,
  rangeOf,
  sourceById,
} from '@/domain/bpFacts';

const num = (metricId: string, period: string): number => {
  const v = factNumber(findFact(FACTS, metricId, period));
  if (v === null) throw new Error(`Missing numeric fact ${metricId} @ ${period}`);
  return v;
};

const raw = (metricId: string, period: string): string =>
  String(findFact(FACTS, metricId, period)?.value ?? '<<missing>>');

describe('Section 53 — real-data acceptance tests (20 checks)', () => {
  it('01 · Q3 2026 underlying RC profit is USD 8,458m vs USD 2,210m in Q3 2025, from the Q3 2026 results', () => {
    const cur = findFact(FACTS, 'underlying_rc_profit', 'Q3 2026')!;
    const prev = findFact(FACTS, 'underlying_rc_profit', 'Q3 2025')!;
    expect(cur.value).toBe(8458);
    expect(prev.value).toBe(2210);
    expect(cur.sourceId).toBe('BP_2026_Q3');
    expect(prev.sourceId).toBe('BP_2026_Q3');
    expect(cur.factType).toBe('actual');
    expect(cur.verification).toBe('verified');
    expect(cur.unit).toBe('USD million');
    const ch = computeChange(8458, 2210);
    expect(ch.absolute).toBe(6248);
    expect(ch.pct!).toBeCloseTo(2.8271, 3);
    expect(num('underlying_rc_profit', '9M 2026')).toBe(17388);
    expect(num('underlying_rc_profit', '9M 2025')).toBe(5944);
    expect(num('underlying_rc_profit', 'Q2 2026')).toBe(5732);
  });

  it('02 · Q3 2026 operating cash flow is USD 14,829m vs USD 7,786m in Q3 2025; 9M 2026 is USD 28,547m', () => {
    expect(num('operating_cash_flow', 'Q3 2026')).toBe(14829);
    expect(num('operating_cash_flow', 'Q3 2025')).toBe(7786);
    expect(num('operating_cash_flow', '9M 2026')).toBe(28547);
    expect(num('operating_cash_flow', '9M 2025')).toBe(16891);
    expect(num('operating_cash_flow', 'Q2 2026')).toBe(10858);
    const ch = computeChange(14829, 7786);
    expect(ch.absolute).toBe(7043);
    expect(ch.pct!).toBeCloseTo(0.9046, 4);
    expect(findFact(FACTS, 'operating_cash_flow', 'Q3 2026')!.sourceId).toBe('BP_2026_Q3');
  });

  it('03 · Capital expenditure is USD 3,036m in Q3 2026 (USD 3,381m Q3 2025), USD 9,412m for 9M 2026 and USD 14,500m for FY 2025', () => {
    expect(num('capital_expenditure', 'Q3 2026')).toBe(3036);
    expect(num('capital_expenditure', 'Q3 2025')).toBe(3381);
    expect(num('capital_expenditure', '9M 2026')).toBe(9412);
    expect(num('capital_expenditure', '9M 2025')).toBe(10365);
    expect(num('capital_expenditure', 'FY 2025')).toBe(14500);
    expect(num('capital_expenditure', 'FY 2024')).toBe(16200);
    expect(findFact(FACTS, 'capital_expenditure', 'FY 2025')!.sourceId).toBe('BP_2025_AR');
    expect(findFact(FACTS, 'capital_expenditure', 'Q3 2026')!.sourceId).toBe('BP_2026_Q3');
  });

  it('04 · Net debt is stored as a point-in-time balance: USD 13,870m at Q3 2026 vs USD 26,054m at Q3 2025', () => {
    const q3 = findFact(FACTS, 'net_debt', 'Q3 2026')!;
    const q3prev = findFact(FACTS, 'net_debt', 'Q3 2025')!;
    expect(q3.value).toBe(13870);
    expect(q3prev.value).toBe(26054);
    expect(num('net_debt', 'Q2 2026')).toBe(22251);
    expect(num('net_debt', 'End FY 2025')).toBe(22200);
    expect(q3.periodLabel).toBe('Q3 2026');
    expect(q3.asOfDate).toBe('2026-09-30');
    expect(q3.sourceId).toBe('BP_2026_Q3');
    // Point-in-time: there is no cumulative "9M" net debt fact that could be mistaken for a flow.
    expect(FACTS.some((f) => f.metricId === 'net_debt' && f.periodLabel.startsWith('9M'))).toBe(false);
  });

  it('05 · FY 2025 underlying RC profit is USD 7,500m and FY 2024 USD 8,900m from the Annual Report', () => {
    const fy25 = findFact(FACTS, 'underlying_rc_profit', 'FY 2025')!;
    const fy24 = findFact(FACTS, 'underlying_rc_profit', 'FY 2024')!;
    expect(fy25.value).toBe(7500);
    expect(fy24.value).toBe(8900);
    expect(fy25.originalValue).toBe('USD 7.5 billion');
    expect(fy24.originalValue).toBe('USD 8.9 billion');
    expect(fy25.sourceId).toBe('BP_2025_AR');
    expect(fy25.periodStart).toBe('2025-01-01');
    expect(fy25.periodEnd).toBe('2025-12-31');
  });

  it('06 · Oil and gas production is approximately 2.3 million boe/day in FY 2025 vs 2.4 in FY 2024', () => {
    const cur = findFact(FACTS, 'oil_gas_production', 'FY 2025')!;
    const prev = findFact(FACTS, 'oil_gas_production', 'FY 2024')!;
    expect(cur.value).toBe(2.3);
    expect(prev.value).toBe(2.4);
    expect(cur.unit).toBe('million boe/day');
    expect(cur.precision).toBe('rounded');
    expect(cur.originalValue?.toLowerCase()).toContain('approximately');
    expect(cur.sourceId).toBe('BP_2025_AR');
  });

  it('07 · ROACE is kept on two non-comparable definitions: 13.9% (FY 2025 reported) vs 11% baseline and >15% by 2030 (broader)', () => {
    const prior = findFact(FACTS, 'roace', 'FY 2025')!;
    const baseline = findFact(FACTS, 'baseline_roace_broader_2025', 'FY 2025 (broader definition)')!;
    const target = findFact(FACTS, 'target_roace_2030', 'By 2030')!;
    expect(prior.value).toBe(13.9);
    expect(prior.sourceId).toBe('BP_2025_AR');
    expect(baseline.value).toBe(11);
    expect(baseline.sourceId).toBe('BP_STRATEGY_2026');
    expect(raw('target_roace_2030', 'By 2030')).toBe('>15% by 2030');
    expect(target.factType).toBe('target');
    expect(target.sourceId).toBe('BP_STRATEGY_2026');
    // The two definitions must never be presented as directly comparable.
    expect(prior.value).not.toBe(baseline.value);
    expect(prior.accountingBasis ?? '').toMatch(/prior|reported/i);
    expect(baseline.accountingBasis ?? baseline.notes ?? '').toMatch(/broader|lease|goodwill/i);
  });

  it('08 · Operational Scope 1 & 2 emissions: 34.3 Mt (FY 2025), 33.6 Mt (FY 2024), 54.5 Mt (2019 baseline); published ~37% reduction checks out', () => {
    expect(num('operational_scope12_emissions', 'FY 2025')).toBe(34.3);
    expect(num('operational_scope12_emissions', 'FY 2024')).toBe(33.6);
    expect(num('operational_scope12_emissions', 'FY 2019 baseline')).toBe(54.5);
    expect(num('operational_scope12_emissions', 'FY 2025')).toBe(num('operational_ghg_emissions', 'FY 2025'));
    const published = findFact(FACTS, 'emissions_reduction_vs_2019', 'FY 2025')!;
    expect(published.value).toBe(37);
    expect(published.originalValue?.toLowerCase()).toContain('approximately');
    expect(published.sourceId).toBe('BP_ESG_2025');
    const calculated = (1 - 34.3 / 54.5) * 100;
    expect(Math.round(calculated)).toBe(37);
    expect(published.precision === 'rounded' || (published.originalValue ?? '').includes('approximately')).toBe(true);
  });

  it('09 · The 2030 emissions target is a 45–50% reduction vs 2019, stored as a published target (not a result)', () => {
    const target = findFact(FACTS, 'target_emissions_reduction_2030', 'By 2030 vs 2019')!;
    expect(target.value).toBe('45–50% reduction by 2030');
    expect(target.factType).toBe('target');
    expect(target.sourceId).toBe('BP_STRATEGY_2026');
    expect(target.periodLabel).toBe('By 2030 vs 2019');
    expect(provenanceOfFact(target)).toBe('public-guidance');
  });

  it('10 · Capital expenditure guidance ranges are coherent: FY 2026 13.5–14.0bn, FY 2027 14–15bn, 2027–2030 frame 13–15bn per year', () => {
    const g26 = findFact(FACTS, 'guidance_2026_capex', 'FY 2026')!;
    const g27 = findFact(FACTS, 'guidance_2027_capex', 'FY 2027')!;
    const frame = findFact(FACTS, 'guidance_2027_2030_capex_frame', '2027–2030')!;
    expect(rangeOf(g26)).toEqual({ low: 13500, high: 14000 });
    expect(rangeOf(g27)).toEqual({ low: 14000, high: 15000 });
    expect(rangeOf(frame)).toEqual({ low: 13000, high: 15000 });
    expect(frame.sourceId).toBe('BP_GUIDANCE_2026');
    expect(frame.factType).toBe('guidance');
    expect(frame.unit).toBe('USD million per year');
    expect(frame.periodLabel).toBe('2027–2030');
    for (const f of [g26, g27, frame]) {
      expect(f.verification).toBe('verified');
      expect(f.value).toEqual({ low: expect.any(Number), high: expect.any(Number) });
      expect(rangeOf(f)!.low).toBeLessThan(rangeOf(f)!.high);
    }
  });

  it('11 · Plan price assumptions are 2025 real terms planning inputs: Brent $70/bbl, Henry Hub $2.8, NBP $14, RIM $15', () => {
    const brent = findFact(FACTS, 'plan_price_brent', '2025 real terms')!;
    const hh = findFact(FACTS, 'plan_price_henry_hub', '2025 real terms')!;
    const nbp = findFact(FACTS, 'plan_price_nbp', '2025 real terms')!;
    const rim = findFact(FACTS, 'plan_price_rim', '2025 real terms')!;
    expect([brent.value, hh.value, nbp.value, rim.value]).toEqual([70, 2.8, 14, 15]);
    for (const f of [brent, hh, nbp, rim]) {
      expect(f.factType).toBe('guidance');
      expect(f.sourceId).toBe('BP_STRATEGY_2026');
      expect(f.periodLabel).toBe('2025 real terms');
    }
  });

  it('12 · Published 2026 rules of thumb are stored as guidance and mirrored by the market indicators (Brent $180m per $1/bbl)', () => {
    const brent = findFact(FACTS, 'sensitivity_2026_brent', 'FY 2026 rule of thumb')!;
    const hh = findFact(FACTS, 'sensitivity_2026_hh', 'FY 2026 rule of thumb')!;
    const nbp = findFact(FACTS, 'sensitivity_2026_nbp', 'FY 2026 rule of thumb')!;
    const rim = findFact(FACTS, 'sensitivity_2026_rim', 'FY 2026 rule of thumb')!;
    expect([brent.value, hh.value, nbp.value, rim.value]).toEqual([180, 30, 10, 340]);
    expect(brent.factType).toBe('guidance');
    expect(brent.sourceId).toBe('BP_GUIDANCE_2026');
    expect(brent.periodLabel).toMatch(/FY 2026/);
    expect(String(brent.originalValue)).toMatch(/180/);
    const mi = MARKET_INDICATORS.find((m) => m.id === 'brent')!;
    expect(mi.sensitivityPerUnit).toBe(180);
    expect(mi.bpPlanPrice).toBe(70);
    expect(mi.sensitivityNote ?? '').toMatch(/2026/);
  });

  it('13 · Capital-discipline and shareholder-return targets are present as published targets on BP_STRATEGY_2026', () => {
    const byId = (metricId: string) => FACTS.find((f) => f.metricId === metricId && f.sourceId === 'BP_STRATEGY_2026')!;
    expect(byId('target_irr_hurdle').value).toBe('at least 15%');
    expect(byId('target_dividend_growth').value).toBe('at least 4% per year');
    expect(String(byId('target_buyback').value)).toMatch(/minimum \$2bn per year/);
    expect(byId('target_reserves_replacement').value).toBe('90–100% average');
    expect(String(byId('target_cost_base_2030').value)).toMatch(/~30% lower/);
    expect(rangeOf(byId('target_adjusted_gearing'))).toEqual({ low: 15, high: 25 });
    expect(byId('baseline_adjusted_gearing_2025').value).toBe(50);
    expect(byId('target_adjusted_eps_cagr').value).toBe('>10% CAGR');
    for (const id of ['target_irr_hurdle', 'target_dividend_growth', 'target_buyback', 'target_adjusted_gearing', 'target_cost_base_2030']) {
      expect(byId(id).factType).toBe('target');
      expect(byId(id).publishedAt).toBe('2026-12-15');
    }
  });

  it('14 · No market prices are fabricated: every market indicator has a null observation with an explicit reason', () => {
    expect(MARKET_INDICATORS.length).toBeGreaterThanOrEqual(6);
    for (const m of MARKET_INDICATORS) {
      expect(m.value).toBeNull();
      expect(m.observedAt).toBeNull();
      expect((m.unavailableReason ?? '').length).toBeGreaterThan(10);
      // A BP plan price is never placed in the market observation field.
      if (m.bpPlanPrice !== undefined && m.bpPlanPrice !== null) expect(m.value).not.toBe(m.bpPlanPrice);
    }
    const withPlan = MARKET_INDICATORS.filter((m) => m.bpPlanPrice !== undefined);
    expect(withPlan.map((m) => m.id).sort()).toEqual(['brent', 'henry-hub', 'nbp', 'rim']);
    expect(withPlan.find((m) => m.id === 'brent')!.bpPlanPrice).toBe(70);
  });

  it('15 · Every fact and source carries complete provenance metadata that resolves to a catalogued source', () => {
    const sourceIds = new Set(SOURCES.map((s) => s.id));
    for (const f of FACTS) {
      expect(sourceIds.has(f.sourceId), `fact ${f.id} references unknown source ${f.sourceId}`).toBe(true);
      expect(f.sourceUrl).toMatch(/^https?:\/\//);
      expect(f.retrievedAt).toBe(RETRIEVED_AT);
      expect(f.publishedAt.length).toBeGreaterThan(4);
      expect(f.metricId.length).toBeGreaterThan(0);
      expect(f.metricName.length).toBeGreaterThan(2);
      expect(f.periodLabel.length).toBeGreaterThan(0);
      expect(f.unit.length).toBeGreaterThan(0);
      expect(f.company).toBe('BP');
      expect(f.id.length).toBeGreaterThan(0);
    }
    for (const s of SOURCES) {
      expect(s.url).toMatch(/^https?:\/\//);
      expect(s.licenseTerms.length).toBeGreaterThan(5);
      expect(s.coverageLimitations.length).toBeGreaterThan(10);
      expect(s.updateFrequency.length).toBeGreaterThan(1);
      expect(sourceById(s.id)?.id).toBe(s.id);
      expect(s.lastSuccessfulRefresh).toBe(s.hasSnapshot ? RETRIEVED_AT : '—');
    }
  });

  it('16 · The verified snapshot has unique IDs and keys, no NaN values and nulls only for explicitly unavailable facts', () => {
    expect(VERIFIED_FACTS).toHaveLength(FACTS.length);
    expect(new Set(FACTS.map((f) => f.id)).size).toBe(FACTS.length);
    const keys = FACTS.map((f) => `${f.metricId}|${f.periodLabel}|${f.segment ?? ''}|${f.sourceId}|${typeof f.value === 'string' ? f.value : ''}`);
    expect(new Set(keys).size).toBe(FACTS.length);
    for (const f of FACTS) {
      expect(f.value).not.toBeUndefined();
      if (typeof f.value === 'number') expect(Number.isFinite(f.value)).toBe(true);
      if (f.value === null) {
        expect(f.verification).toBe('unverified');
        expect(f.metricId.startsWith('unknown_')).toBe(true);
        expect((f.notes ?? '').length).toBeGreaterThan(10);
      } else {
        expect(f.verification).toBe('verified');
      }
      if (f.value !== null && (f.factType === 'actual' || f.factType === 'guidance' || f.factType === 'target')) {
        expect(f.verification).toBe('verified');
      }
    }
    expect(FACTS.filter((f) => f.value === null).length).toBe(3);
  });

  it('17 · Curated passages and the public asset registry only reference catalogued sources and disclosed facts', () => {
    const sourceIds = new Set(SOURCES.map((s) => s.id));
    expect(PASSAGES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(PASSAGES.map((p) => p.id)).size).toBe(PASSAGES.length);
    for (const p of PASSAGES) {
      expect(sourceIds.has(p.sourceId)).toBe(true);
      expect(p.title.length).toBeGreaterThan(2);
      expect(p.section.length).toBeGreaterThan(1);
      expect(p.text.length).toBeGreaterThan(40);
    }
    expect(PUBLIC_ASSETS.length).toBeGreaterThanOrEqual(12);
    expect(new Set(PUBLIC_ASSETS.map((a) => a.id)).size).toBe(PUBLIC_ASSETS.length);
    for (const a of PUBLIC_ASSETS) {
      expect(sourceIds.has(a.sourceId)).toBe(true);
      expect(a.latitude).toBeGreaterThanOrEqual(-90);
      expect(a.latitude).toBeLessThanOrEqual(90);
      expect(a.longitude).toBeGreaterThanOrEqual(-180);
      expect(a.longitude).toBeLessThanOrEqual(180);
      // Asset-level economics are never invented: capex is either disclosed or explicitly marked unavailable.
      expect((a.capexDisclosure ?? '').length).toBeGreaterThan(3);
    }
  });

  it('18 · Source catalog distinguishes 7 snapshot-backed sources from 7 unavailable external feeds', () => {
    expect(SOURCES.length).toBe(14);
    const withSnap = SOURCES.filter((s) => s.hasSnapshot);
    const without = SOURCES.filter((s) => !s.hasSnapshot);
    expect(withSnap).toHaveLength(7);
    expect(without).toHaveLength(7);
    for (const s of withSnap) {
      expect(s.status).toBe('snapshot');
      expect(s.indexedDocuments).toBeGreaterThan(0);
    }
    for (const s of without) {
      expect(s.status).toBe('unavailable');
      expect(s.indexedDocuments).toBe(0);
      expect(s.snapshotNote.length).toBeGreaterThan(5);
    }
  });

  it('19 · Derived change helpers compute absolute and percentage movements from reported figures', () => {
    const ocf = computeChange(14829, 7786);
    expect(ocf.absolute).toBe(7043);
    expect(ocf.pct).toBeCloseTo(0.9046, 4);
    expect(ocf.zeroDenominator).toBe(false);
    const urc = computeChange(8458, 2210);
    expect(urc.absolute).toBe(6248);
    expect(urc.pct).toBeCloseTo(2.8271, 3);
    const nd = computeChange(13870, 26054);
    expect(nd.absolute).toBe(-12184);
    expect(nd.pct).toBeCloseTo(-0.4676, 4);
    const zero = computeChange(5, 0);
    expect(zero.pct).toBeNull();
    expect(zero.zeroDenominator).toBe(true);
    expect(computeCagr(100, 121, 2)).toBeCloseTo(0.1, 9);
    expect(computeCagr(0, 121, 2)).toBeNull();
    expect(computeCagr(100, 121, 0)).toBeNull();
  });

  it('20 · Provenance classification maps each fact type correctly and never mislabels demo or unavailable data', () => {
    expect(provenanceOfFact({ factType: 'actual', value: 8458 })).toBe('verified-fact');
    expect(provenanceOfFact({ factType: 'guidance', value: { low: 13000, high: 15000 } })).toBe('public-guidance');
    expect(provenanceOfFact({ factType: 'target', value: '>15% by 2030' })).toBe('public-guidance');
    expect(provenanceOfFact({ factType: 'external', value: 1 })).toBe('external-market');
    expect(provenanceOfFact({ factType: 'demo', value: 1 })).toBe('demo-data');
    expect(provenanceOfFact({ factType: 'estimate', value: 1 })).toBe('model-estimate');
    expect(provenanceOfFact({ factType: 'actual', value: null })).toBe('unknown');
    expect(provenanceOfFact({ factType: 'guidance', value: null })).toBe('unknown');
    // Snapshot date is pinned so the UI can state how fresh the bundled data is.
    expect(SNAPSHOT_DATE).toBe('2026-12-28');
    expect(RETRIEVED_AT.startsWith('2026-12-28')).toBe(true);
  });
});
