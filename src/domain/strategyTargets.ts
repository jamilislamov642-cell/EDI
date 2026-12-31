// Strategy target tracker: separates published BP targets (guidance) from latest reported actuals
// and only calculates progress where comparable data exists.

import type { FactRecord } from '@/types/models';
import { findFact, factNumber, sourceById } from '@/domain/bpFacts';
import { fmtNum, fmtPct } from '@/domain/format';

export interface TargetRow {
  id: string;
  name: string;
  target: string;
  targetDate: string;
  baseline: string;
  latestActual: string;
  progress: { calculable: boolean; label: string; detail?: string };
  sourceId: string;
  sourceTitle: string;
  methodology: string;
  caution: string;
}

function val(facts: FactRecord[], metricId: string, period: string): FactRecord | undefined {
  return findFact(facts, metricId, period);
}

export function buildStrategyTargets(facts: FactRecord[]): TargetRow[] {
  const st = sourceById('BP_STRATEGY_2026')!;
  const esg = sourceById('BP_ESG_2025')!;

  const emissions2019 = factNumber(val(facts, 'operational_scope12_emissions', 'FY 2019 baseline')) ?? 54.5;
  const emissions2025 = factNumber(val(facts, 'operational_scope12_emissions', 'FY 2025')) ?? 34.3;
  const calcReduction = 1 - emissions2025 / emissions2019;
  const progressTo45 = calcReduction / 0.45;
  const progressTo50 = calcReduction / 0.5;

  const opex9m26 = factNumber(val(facts, 'underlying_opex', '9M 2026'));
  const opex9m25 = factNumber(val(facts, 'underlying_opex', '9M 2025'));

  return [
    {
      id: 't-eps',
      name: 'Adjusted EPS growth',
      target: 'More than 10% compound annual growth, 2025–2030',
      targetDate: '2030',
      baseline: '2025 adjusted EPS level (not stated in the loaded snapshot)',
      latestActual: 'Not calculable from the loaded snapshot; no adjusted EPS figure is loaded',
      progress: { calculable: false, label: 'Not calculable', detail: 'Requires adjusted EPS for the base year and a later comparable period, which are not in the loaded snapshot.' },
      sourceId: st.id,
      sourceTitle: st.name,
      methodology: 'Adjusted EPS (formerly underlying profit per ordinary share); conditional on BP’s price assumptions.',
      caution: 'Forward-looking target. Not an achieved result. Do not confuse with the separate 2025–2027 guidance for adjusted EPS growth.',
    },
    {
      id: 't-fcf',
      name: 'Adjusted free cash flow growth',
      target: 'Around 10% compound annual growth, 2025–2030',
      targetDate: '2030',
      baseline: '2025 adjusted free cash flow (not stated in the loaded snapshot)',
      latestActual: 'Not calculable from the loaded snapshot',
      progress: { calculable: false, label: 'Not calculable', detail: 'The updated adjusted free cash flow definition applies from Q1 2027 and is not comparable with earlier measures without published reconciliation.' },
      sourceId: st.id,
      sourceTitle: st.name,
      methodology: 'Updated definition includes working capital movements, lease and hybrid payments, NCI dividends and ESOP share repurchases.',
      caution: 'Not comparable with the 2027 adjusted free cash flow target announced in 2025.',
    },
    {
      id: 't-roace',
      name: 'ROACE (broader definition)',
      target: 'Above 15% by 2030',
      targetDate: '2030',
      baseline: '11% in 2025 (broader definition, as published in the strategy update)',
      latestActual: `FY2025 ROACE reported under the prior definition: ${(factNumber(val(facts, 'roace', 'FY 2025')) ?? 13.9).toFixed(1)}%`,
      progress: { calculable: false, label: 'Not comparable', detail: '2025 baseline on the broader definition is 11%. The 13.9% FY2025 reported ROACE uses a different definition and must not be compared directly with the target.' },
      sourceId: st.id,
      sourceTitle: st.name,
      methodology: 'Broader definition includes lease liabilities and goodwill in capital employed.',
      caution: 'Methodology change: do not compare ROACE across definitions.',
    },
    {
      id: 't-gearing',
      name: 'Adjusted gearing',
      target: '15–25% through the cycle',
      targetDate: 'Through the cycle',
      baseline: '50% at the end of 2025',
      latestActual: 'Not disclosed in the loaded snapshot (Q3 2026 release discloses net debt of USD 13,870 million, not adjusted gearing)',
      progress: { calculable: false, label: 'Not calculable', detail: 'Adjusted gearing is not available for a period after end-2025 in the loaded snapshot. Net debt is not a substitute.' },
      sourceId: st.id,
      sourceTitle: st.name,
      methodology: 'Adjusted gearing ratio (formerly financial leverage ratio); from Q4 2026 the Gulf of America settlement liability is excluded following creation of the Trust.',
      caution: 'No inference is drawn from the net debt movement.',
    },
    {
      id: 't-reliability',
      name: 'Upstream plant reliability and refining availability',
      target: 'Around 96% every year, 2027–2030',
      targetDate: '2027–2030',
      baseline: 'FY2025: upstream 96.1%; refining 96.3%',
      latestActual: `Q3 2026: upstream ${factNumber(val(facts, 'upstream_plant_reliability', 'Q3 2026')) ?? 95.3}%; refining ${factNumber(val(facts, 'refining_availability', 'Q3 2026')) ?? 96.5}%; FY2025: upstream 96.1%, refining 96.3%`,
      progress: { calculable: false, label: 'Latest actuals reported', detail: 'The target applies to 2027–2030. Recent actuals are shown for context only and do not indicate the target has been achieved.' },
      sourceId: st.id,
      sourceTitle: st.name,
      methodology: 'Upstream plant reliability: 100% less unplanned deferrals over installed capacity for BP-operated assets. Refining availability: Solomon Associates operational availability.',
      caution: 'Target period begins in 2027.',
    },
    {
      id: 't-production',
      name: 'Upstream production growth',
      target: '2% a year, 2027–2030 (vs decline of around 1% a year like-for-like, 2025–2027)',
      targetDate: '2027–2030',
      baseline: 'FY2025 reported production approximately 2.3 million boe/day (FY2024: approximately 2.4)',
      latestActual: `Q3 2026 reported upstream production: ${fmtNum(factNumber(val(facts, 'upstream_production', 'Q3 2026')) ?? 2220)} thousand boe/day`,
      progress: { calculable: false, label: 'Not calculable', detail: 'Growth target starts in 2027; one quarter is not a trend. Q3 2026 2.220 million boe/day sits inside FY2026 guidance of 2.210–2.240 million boe/day.' },
      sourceId: st.id,
      sourceTitle: st.name,
      methodology: 'Reported upstream production. FY2025 figure uses combined subsidiaries and equity-accounted entities basis.',
      caution: 'Do not infer that the 2027–2030 target has been achieved from recent quarters.',
    },
    {
      id: 't-opex',
      name: 'Underlying operating expenditure',
      target: 'Around USD 6 billion lower by 2030 than in 2025, to around USD 16 billion, including more than USD 3.5 billion of savings',
      targetDate: '2030',
      baseline: 'Cost base of USD 22 billion in 2025 (strategy press release); FY2025 structural cost reduction cumulative USD 2.8 billion since 2023',
      latestActual:
        opex9m26 && opex9m25
          ? `9M 2026 underlying operating expenditure: USD ${fmtNum(opex9m26)} million vs USD ${fmtNum(opex9m25)} million in 9M 2025 (${fmtPct(opex9m26 / opex9m25 - 1, 1)})`
          : 'Not available',
      progress: { calculable: false, label: 'Directional context only', detail: 'Underlying operating expenditure is a different measure from the cost base cited in the target, and nine-month figures are not directly comparable with a full-year baseline. No progress percentage is calculated.' },
      sourceId: st.id,
      sourceTitle: st.name,
      methodology: 'Underlying operating expenditure (non-IFRS; revised following IFRS 18 reclassifications) is a different measure from the cost base of USD 22 billion cited in the press release.',
      caution: 'Measure mismatch: do not equate underlying operating expenditure with the strategy cost base.',
    },
    {
      id: 't-emissions',
      name: 'Scope 1 and 2 operated emissions',
      target: '45–50% reduction by 2030 against 2019',
      targetDate: '2030',
      baseline: `${emissions2019.toFixed(1)} MtCO2e in 2019`,
      latestActual: `${emissions2025.toFixed(1)} MtCO2e in FY2025`,
      progress: {
        calculable: true,
        label: `${fmtPct(calcReduction, 1)} achieved vs 2019 (calculated)`,
        detail: `EDI calculation: 1 − ${emissions2025.toFixed(1)} ÷ ${emissions2019.toFixed(1)} = ${fmtPct(calcReduction, 2)}. That equals ${fmtPct(progressTo45, 0)} of the 45% goal and ${fmtPct(progressTo50, 0)} of the 50% goal. BP published approximately 37% for 2025.`,
      },
      sourceId: esg.id,
      sourceTitle: esg.name,
      methodology: 'Operational control boundary, Scope 1 and 2 (market-based Scope 2), CO2e basis. 2025 operational control boundary adjusted with less than 1% impact on 2025 reported emissions.',
      caution: 'Absolute operational emissions only. Intensity metrics are never added to or combined with absolute emissions. Not full lifecycle accounting.',
    },
  ];
}

export const STRATEGY_SUMMARY = {
  announcementDate: '2026-12-15',
  sourceId: 'BP_STRATEGY_2026',
  sourceUrl: sourceById('BP_STRATEGY_2026')!.url,
  guidanceSourceId: 'BP_GUIDANCE_2026',
  pillars: [
    { title: 'Stronger Upstream', detail: 'Higher-value barrels from a more resilient portfolio; divesting barrels earning about $4/bbl and replacing them with barrels expected to earn around $17/bbl; Upstream ROACE from 11% (2025) to 14% (2030).' },
    { title: 'Stronger Downstream', detail: 'Resilient earnings growth through operational excellence and value-chain integration; earnings up more than 25% from 2025 and ROACE above 18% by 2030 (vs 15% in 2025).' },
    { title: 'Stronger Trading', detail: 'Supply, Trading and Shipping contributed on average $5 billion of post-tax earnings per year over the past five years, more than half from BP assets and contracted portfolio.' },
    { title: 'Cost discipline', detail: 'Cost base down around 30% by 2030, from $22 billion in 2025 to approximately $16 billion; more than $3.5 billion from business improvements and cost efficiency.' },
    { title: 'Shareholder value per share', detail: 'Dividend expected to grow at least 4% per year; buybacks of at least $2 billion per year once adjusted gearing is within 15–25%; growth investment of $1–3 billion per year at an IRR hurdle of at least 15%.' },
    { title: 'Emissions and safety', detail: 'Scope 1 and 2 operated emissions reduction of 45–50% by 2030 vs 2019; around 96% upstream reliability and refining availability every year 2027–2030.' },
  ],
  planPrices: [
    { label: 'Brent', value: '$70/bbl' },
    { label: 'Henry Hub', value: '$2.8/mmBtu' },
    { label: 'UK NBP', value: '$14/mmBtu' },
    { label: 'Refining indicator margin', value: '$15/bbl' },
  ],
  planPricesNote: 'All in 2025 real terms. These are BP planning assumptions, not market price observations and not EDI forecasts.',
  measureChanges: [
    'From Q1 2027 BP is renaming some non-IFRS measures: adjusted earnings (formerly underlying RC profit attributable to BP shareholders); adjusted gearing ratio (formerly financial leverage ratio).',
    'ROACE is broadened to include lease liabilities and goodwill: not comparable with the 2027 ROACE target announced in 2025.',
    'Adjusted free cash flow is updated to include working capital, lease and hybrid payments, NCI dividends and ESOP share repurchases: not comparable with the 2027 target announced in 2025.',
    'Reporting segments change from 1 January 2027 to Upstream and Downstream. Historical segment figures are not restated without published reconciliation data.',
  ],
};
