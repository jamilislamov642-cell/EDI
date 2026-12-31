// Energy Analyst: deterministic, local question answering grounded in verified public
// records, the published passage index and the EDI financial engine. No network calls,
// no generative model, no fabricated citations. Unsupported questions return an explicit
// limitation instead of an answer.

import type {
  AssistantAction,
  AssistantEvidence,
  AssistantMetric,
  AssistantResponse,
  BpLabState,
  Decision,
  FactRecord,
  Project,
  Scenario,
  ScenarioResult,
} from '@/types/models';
import {
  computeChange,
  factNumber,
  findFact,
  MARKET_INDICATORS,
  PASSAGES,
  passageById,
  PUBLIC_ASSETS,
  rangeOf,
  sourceById,
} from '@/domain/bpFacts';
import { fmtEmissions, fmtIntensity, fmtMWh, fmtNum, fmtPct, fmtSignedPct, fmtUsdM, fmtVolume } from '@/domain/format';
import { computeSensitivity, runScenario, STRESS_TEST_NOTE } from '@/domain/finance';
import { baseAssumptionsForProject, isLevelizedCostEligible, resultForScenario } from '@/domain/seed';
import { isCommitted, priorityDecisions, projectBaseResultCached, summarizePortfolio } from '@/domain/portfolio';
import { buildRecommendation } from '@/domain/scoring';
import { BP_LAB_DISCLAIMER, evaluateBpLab } from '@/domain/bpLab';

export interface AssistantContext {
  facts: FactRecord[];
  projects: Project[];
  scenarios: Scenario[];
  decisions: Decision[];
  bpLab: BpLabState;
}

export const NOT_AVAILABLE_TEXT =
  'That information is not available in the verified public dataset. I can only answer from the loaded public BP disclosures, the demonstration portfolio data and the EDI financial engine.';

export const SUGGESTED_QUESTIONS: Array<{ category: string; questions: string[] }> = [
  {
    category: 'BP public facts',
    questions: [
      'Compare Q3 2026 operating cash flow with Q3 2025',
      'What changed in net debt between Q2 2026 and Q3 2026?',
      'How do FY2025 operational emissions compare with the 2019 baseline?',
      'What is the difference between the FY2025 ROACE and the 2030 target?',
    ],
  },
  {
    category: 'Strategy and guidance',
    questions: [
      'Which BP targets relate to capital discipline?',
      'What are BP’s plan price assumptions?',
      'What are the limitations of the published Brent sensitivity?',
      'What changes in BP’s reporting segments from 2027?',
    ],
  },
  {
    category: 'Portfolio model (demo data)',
    questions: [
      'Which projects have the highest modeled NPV?',
      'What happens if capital costs rise by 15% for Northstar?',
      'Compare Base Case and High Demand for Northstar',
      'What assumptions drive this recommendation?',
      'Which projects are most sensitive to energy prices?',
      'Which scenario has the lowest estimated emissions?',
    ],
  },
  {
    category: 'BP decision lab (hypothetical)',
    questions: ['How should the $1bn hypothetical budget be allocated?'],
  },
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function moneyM(n: number): string {
  return `$${fmtNum(n)}m`;
}

function signedMoneyM(n: number): string {
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}$${fmtNum(Math.abs(n))}m`;
}

function normalize(q: string): string {
  return q
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function evFromFact(f: FactRecord): AssistantEvidence {
  const s = sourceById(f.sourceId);
  return {
    sourceId: f.sourceId,
    title: s?.name ?? f.sourceId,
    url: f.sourceUrl || s?.url || '#',
    section: [f.sourceSection, f.accountingBasis].filter(Boolean).join(' · ') || f.metricName,
    period: f.periodLabel,
    quote: f.quote,
  };
}

function evFromSource(sourceId: string, section?: string, period?: string, quote?: string): AssistantEvidence | null {
  const s = sourceById(sourceId);
  if (!s) return null;
  return { sourceId: s.id, title: s.name, url: s.url, section, period, quote };
}

function evFromPassage(passageId: string): AssistantEvidence | null {
  const p = passageById(passageId);
  if (!p) return null;
  const s = sourceById(p.sourceId);
  return { sourceId: p.sourceId, title: s?.name ?? p.sourceId, url: s?.url ?? '#', section: `${p.title} — ${p.section}`, period: p.period, quote: p.text };
}

function dedupeEvidence(list: Array<AssistantEvidence | null | undefined>): AssistantEvidence[] {
  const out: AssistantEvidence[] = [];
  const seen = new Set<string>();
  for (const e of list) {
    if (!e) continue;
    const k = `${e.sourceId}|${e.section ?? ''}|${e.period ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out;
}

interface Draft {
  answerType: AssistantResponse['answerType'];
  answer: string;
  reportingPeriod?: string;
  metrics?: AssistantMetric[];
  evidence?: Array<AssistantEvidence | null | undefined>;
  calculation?: string;
  limitations?: string[];
  actions?: AssistantAction[];
  followUps?: string[];
}

const SNAPSHOT_NOTE = 'Answered from the verified offline snapshot loaded on 28 December 2026; this is not a live data feed.';

function finalize(question: string, d: Draft): AssistantResponse {
  const answer = d.answer;
  return {
    id: `ar-${hashString(question + '|' + answer)}`,
    question,
    answerType: d.answerType,
    answer,
    reportingPeriod: d.reportingPeriod,
    metrics: d.metrics ?? [],
    evidence: dedupeEvidence(d.evidence ?? []),
    calculation: d.calculation,
    limitations: Array.from(new Set(d.limitations ?? [])),
    actions: d.actions ?? [],
    followUps: d.followUps ?? [],
  };
}

function limitation(question: string, text: string, extra?: Partial<Draft>): AssistantResponse {
  return finalize(question, {
    answerType: 'limitation',
    answer: text,
    limitations: ['No verified supporting evidence is available for this question in the loaded snapshot.', 'EDI does not estimate, guess or fabricate data to fill gaps.'],
    followUps: ['Compare Q3 2026 operating cash flow with Q3 2025', 'Which BP targets relate to capital discipline?', 'Which projects have the highest modeled NPV?'],
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// Period detection
// ---------------------------------------------------------------------------

const PERIOD_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'Q3 2026', re: /\bq3[\s-]*(?:fy\s*)?2026\b|third quarter (?:of )?2026/ },
  { label: 'Q2 2026', re: /\bq2[\s-]*(?:fy\s*)?2026\b|second quarter (?:of )?2026/ },
  { label: 'Q1 2026', re: /\bq1[\s-]*(?:fy\s*)?2026\b|first quarter (?:of )?2026/ },
  { label: 'Q4 2025', re: /\bq4[\s-]*(?:fy\s*)?2025\b|fourth quarter (?:of )?2025/ },
  { label: 'Q3 2025', re: /\bq3[\s-]*(?:fy\s*)?2025\b|third quarter (?:of )?2025/ },
  { label: 'Q2 2025', re: /\bq2[\s-]*(?:fy\s*)?2025\b|second quarter (?:of )?2025/ },
  { label: '9M 2026', re: /\b9m[\s-]*2026\b|nine months (?:of |ended [a-z]+ )?2026|first nine months (?:of )?2026/ },
  { label: '9M 2025', re: /\b9m[\s-]*2025\b|nine months (?:of |ended [a-z]+ )?2025|first nine months (?:of )?2025/ },
  { label: 'FY 2025', re: /\bfy[\s-]*2025\b|full[\s-]year 2025|financial year 2025|annual 2025/ },
  { label: 'FY 2024', re: /\bfy[\s-]*2024\b|full[\s-]year 2024|financial year 2024|annual 2024/ },
  { label: 'End FY 2025', re: /\bend(?:ing)? (?:of )?(?:fy )?2025\b|year[\s-]end 2025|end-2025/ },
  { label: 'FY 2019 baseline', re: /\b2019\b/ },
];

function detectPeriods(q: string): string[] {
  const hits: Array<{ label: string; index: number }> = [];
  for (const p of PERIOD_PATTERNS) {
    const m = q.match(p.re);
    if (m && m.index !== undefined) hits.push({ label: p.label, index: m.index });
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.label);
}

// ---------------------------------------------------------------------------
// Generic numeric metric comparison (reported actuals only)
// ---------------------------------------------------------------------------

interface MetricSpec {
  metricId: string;
  label: string;
  /** ordered most recent → oldest */
  periods: string[];
  defaultPair: [string, string];
  kind: 'money' | 'points' | 'plain';
  unitLabel: string;
  fmt: (n: number) => string;
  passageId?: string;
  extraSentences?: (factFor: (metricId: string, period: string) => FactRecord | undefined) => string[];
  limitations: string[];
  followUps?: string[];
  actions?: AssistantAction[];
}

function runMetricComparison(spec: MetricSpec, q: string, facts: FactRecord[]): AssistantResponse | null {
  const found = detectPeriods(q).filter((l) => spec.periods.includes(l));
  let p1: string;
  let p2: string;
  if (found.length >= 2) {
    p1 = found[0];
    p2 = found[1];
  } else if (found.length === 1) {
    p1 = found[0];
    p2 = spec.defaultPair[0] === p1 ? spec.defaultPair[1] : spec.defaultPair[0];
  } else {
    [p1, p2] = spec.defaultPair;
  }
  let fCur = findFact(facts, spec.metricId, p1);
  let fPrev = findFact(facts, spec.metricId, p2);
  if (!fCur || !fPrev) return null;
  // Present the later period as "current".
  if (spec.periods.indexOf(p1) > spec.periods.indexOf(p2)) {
    const tmpLabel = p1;
    p1 = p2;
    p2 = tmpLabel;
    const tmpFact = fCur;
    fCur = fPrev;
    fPrev = tmpFact;
  }
  const cur = factNumber(fCur);
  const prev = factNumber(fPrev);
  if (cur === null || prev === null) return null;
  const ch = computeChange(cur, prev);
  const absTxt =
    spec.kind === 'money'
      ? moneyM(Math.abs(ch.absolute))
      : spec.kind === 'points'
        ? `${Math.abs(ch.absolute).toFixed(1)} percentage points`
        : `${fmtNum(Math.abs(ch.absolute), 1)} ${spec.unitLabel}`;
  const direction = ch.absolute > 0 ? 'an increase' : ch.absolute < 0 ? 'a decrease' : 'no change';
  const changeTxt = ch.absolute === 0 ? 'no change' : `${direction} of ${absTxt}`;
  const pctTxt = ch.pct === null ? null : fmtSignedPct(ch.pct);
  const sentence =
    ch.absolute === 0
      ? `${spec.label} was unchanged at ${spec.fmt(cur)} in both ${p1} and ${p2}.`
      : `${spec.label} was ${spec.fmt(cur)} in ${p1} compared with ${spec.fmt(prev)} in ${p2} — ${changeTxt}${pctTxt ? ` (${pctTxt})` : ''}.`;

  const extras = spec.extraSentences ? spec.extraSentences((mid, per) => findFact(facts, mid, per)) : [];
  const metrics: AssistantMetric[] = [
    { label: `${spec.label} · ${p1}`, value: spec.fmt(cur) },
    { label: `${spec.label} · ${p2}`, value: spec.fmt(prev) },
    { label: 'Calculated change', value: `${ch.absolute > 0 ? '+' : ch.absolute < 0 ? '−' : ''}${absTxt}`, comparison: pctTxt ?? 'percentage not meaningful (zero base)' },
  ];
  const calculation =
    spec.kind === 'money'
      ? `${fmtNum(cur)} − ${fmtNum(prev)} = ${signedMoneyM(ch.absolute)}${ch.pct !== null ? `; ${signedMoneyM(ch.absolute)} ÷ ${fmtNum(prev)} = ${fmtSignedPct(ch.pct, 2)}` : ''}. Percentages are calculated by EDI.`
      : spec.kind === 'points'
        ? `${cur} − ${prev} = ${ch.absolute >= 0 ? '+' : ''}${ch.absolute.toFixed(1)} percentage points. Percentage-point differences are used for rates and ratios.`
        : `${fmtNum(cur)} − ${fmtNum(prev)} = ${ch.absolute >= 0 ? '+' : ''}${fmtNum(ch.absolute, 1)} ${spec.unitLabel}.`;

  return finalize(q, {
    answerType: 'factual',
    answer: [sentence, ...extras].join(' '),
    reportingPeriod: `${p1} vs ${p2}`,
    metrics,
    evidence: [spec.passageId ? evFromPassage(spec.passageId) : null, evFromFact(fCur), evFromFact(fPrev)],
    calculation,
    limitations: [...spec.limitations, SNAPSHOT_NOTE],
    actions: spec.actions,
    followUps: spec.followUps,
  });
}

// ---------------------------------------------------------------------------
// Specific BP fact handlers
// ---------------------------------------------------------------------------

function handleOperatingCashFlow(q: string, facts: FactRecord[]): AssistantResponse | null {
  return runMetricComparison(
    {
      metricId: 'operating_cash_flow',
      label: 'Operating cash flow',
      periods: ['Q3 2026', 'Q2 2026', '9M 2026', '9M 2025', 'FY 2025', 'FY 2024', 'Q3 2025'],
      defaultPair: ['Q3 2026', 'Q3 2025'],
      kind: 'money',
      unitLabel: 'USD million',
      fmt: moneyM,
      passageId: 'ps-q3-ocf',
      extraSentences: (f) => {
        const q2 = factNumber(f('operating_cash_flow', 'Q2 2026'));
        const nine26 = factNumber(f('operating_cash_flow', '9M 2026'));
        const nine25 = factNumber(f('operating_cash_flow', '9M 2025'));
        const out: string[] = [];
        if (q2 !== null) out.push(`For reference, Q2 2026 operating cash flow was ${moneyM(q2)}.`);
        if (nine26 !== null && nine25 !== null) out.push(`First nine months 2026: ${moneyM(nine26)} versus ${moneyM(nine25)} in 9M 2025.`);
        return out;
      },
      limitations: [
        'Operating cash flow is a cash-flow measure for the stated period; it is not profit and is not comparable with underlying replacement cost profit.',
        'The loaded snapshot does not include the underlying drivers of the change, so no cause is attributed.',
      ],
      followUps: ['What changed in net debt between Q2 2026 and Q3 2026?', 'Compare Q3 2026 underlying RC profit with Q3 2025'],
      actions: [{ label: 'Open source registry', route: '/sources' }],
    },
    q,
    facts,
  );
}

function handleUnderlyingRcProfit(q: string, facts: FactRecord[]): AssistantResponse | null {
  return runMetricComparison(
    {
      metricId: 'underlying_rc_profit',
      label: 'Underlying replacement cost profit',
      periods: ['Q3 2026', 'Q2 2026', 'Q3 2025', '9M 2026', '9M 2025', 'FY 2025', 'FY 2024'],
      defaultPair: ['Q3 2026', 'Q3 2025'],
      kind: 'money',
      unitLabel: 'USD million',
      fmt: moneyM,
      passageId: 'ps-q3-urc',
      extraSentences: (f) => {
        const cur = factNumber(f('underlying_rc_profit', 'Q3 2026'));
        const q2 = factNumber(f('underlying_rc_profit', 'Q2 2026'));
        const pat = factNumber(f('profit_attributable', 'Q3 2026'));
        const out: string[] = [];
        if (cur !== null && q2 !== null) out.push(`Against Q2 2026 (${moneyM(q2)}), the change is ${fmtUsdM(cur - q2, { sign: true })}.`);
        if (pat !== null) out.push(`Profit attributable to BP shareholders (IFRS) for Q3 2026 was ${moneyM(pat)} — a different measure from underlying RC profit.`);
        return out;
      },
      limitations: [
        'Underlying replacement cost profit is a non-IFRS measure as defined by BP. From Q1 2027 BP is renaming it “adjusted earnings”.',
        'Do not mix underlying RC profit (attributable to BP shareholders, after tax and interest) with segment underlying RC profit before interest and tax, which is disclosed on a different basis.',
      ],
      followUps: ['Compare Q3 2026 operating cash flow with Q3 2025', 'What changed in net debt between Q2 2026 and Q3 2026?'],
    },
    q,
    facts,
  );
}

function handleNetDebt(q: string, facts: FactRecord[]): AssistantResponse | null {
  return runMetricComparison(
    {
      metricId: 'net_debt',
      label: 'Net debt',
      periods: ['Q3 2026', 'Q2 2026', 'Q3 2025', 'End FY 2025'],
      defaultPair: ['Q3 2026', 'Q2 2026'],
      kind: 'money',
      unitLabel: 'USD million',
      fmt: moneyM,
      passageId: 'ps-q3-netdebt',
      extraSentences: (f) => {
        const cur = factNumber(f('net_debt', 'Q3 2026'));
        const yago = factNumber(f('net_debt', 'Q3 2025'));
        const out: string[] = [];
        if (cur !== null && yago !== null) out.push(`Against 30 September 2025 (${moneyM(yago)}) net debt is ${fmtUsdM(cur - yago, { sign: true })}.`);
        out.push('Net debt is a point-in-time balance: it is compared between dates and is never summed across quarters.');
        return out;
      },
      limitations: [
        'Net debt is a balance, not a flow. It is never summed across quarters.',
        'Adjusted gearing for Q3 2026 is not disclosed in the loaded snapshot and is not estimated; net debt is not a proxy for it.',
      ],
      followUps: ['What is the difference between the FY2025 ROACE and the 2030 target?', 'Which BP targets relate to capital discipline?'],
      actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
    },
    q,
    facts,
  );
}

function handleCapexActuals(q: string, facts: FactRecord[]): AssistantResponse | null {
  return runMetricComparison(
    {
      metricId: 'capital_expenditure',
      label: 'Capital expenditure',
      periods: ['Q3 2026', 'Q2 2026', 'Q3 2025', '9M 2026', '9M 2025', 'FY 2025', 'FY 2024'],
      defaultPair: ['Q3 2026', 'Q3 2025'],
      kind: 'money',
      unitLabel: 'USD million',
      fmt: moneyM,
      passageId: 'ps-q3-capex',
      extraSentences: (f) => {
        const nine26 = factNumber(f('capital_expenditure', '9M 2026'));
        const nine25 = factNumber(f('capital_expenditure', '9M 2025'));
        return nine26 !== null && nine25 !== null ? [`First nine months 2026: ${moneyM(nine26)} versus ${moneyM(nine25)} in 9M 2025.`] : [];
      },
      limitations: [
        'Quarterly capital expenditure is a cash outflow presented as a positive expenditure amount.',
        'FY2026 guidance includes approximately USD 5.7 billion of Deepwater Horizon Trust funding; quarterly actuals do not separate it in the loaded snapshot.',
      ],
      followUps: ['What is BP’s capex guidance for 2026 and 2027?', 'Compare Q3 2026 operating cash flow with Q3 2025'],
    },
    q,
    facts,
  );
}

function handleOpex(q: string, facts: FactRecord[]): AssistantResponse | null {
  return runMetricComparison(
    {
      metricId: 'underlying_opex',
      label: 'Underlying operating expenditure',
      periods: ['Q3 2026', 'Q2 2026', 'Q3 2025', '9M 2026', '9M 2025'],
      defaultPair: ['9M 2026', '9M 2025'],
      kind: 'money',
      unitLabel: 'USD million',
      fmt: moneyM,
      passageId: 'ps-q3-opex',
      extraSentences: (f) => {
        const q3 = factNumber(f('underlying_opex', 'Q3 2026'));
        const q3y = factNumber(f('underlying_opex', 'Q3 2025'));
        return q3 !== null && q3y !== null ? [`Q3 2026 alone was ${moneyM(q3)} versus ${moneyM(q3y)} in Q3 2025.`] : [];
      },
      limitations: [
        'Underlying operating expenditure is a non-IFRS measure (revised following IFRS 18 reclassifications).',
        'It is a different measure from the USD 22 billion “cost base” cited in the December 2026 strategy update; the two must not be equated.',
      ],
      followUps: ['Which BP targets relate to capital discipline?', 'What is BP’s capex guidance for 2026 and 2027?'],
    },
    q,
    facts,
  );
}

function handleProduction(q: string, facts: FactRecord[]): AssistantResponse | null {
  const fQ3 = findFact(facts, 'upstream_production', 'Q3 2026');
  const v = factNumber(fQ3);
  if (v === null) return null;
  const g = rangeOf(findFact(facts, 'guidance_2026_production', 'FY 2026'));
  const fy25 = factNumber(findFact(facts, 'oil_gas_production', 'FY 2025'));
  const fy24 = factNumber(findFact(facts, 'oil_gas_production', 'FY 2024'));
  const metrics: AssistantMetric[] = [{ label: 'Reported upstream production · Q3 2026', value: `${fmtNum(v)} thousand boe/day (${(v / 1000).toFixed(3)} million boe/day)` }];
  if (g) metrics.push({ label: 'FY 2026 guidance range', value: `${g.low.toFixed(3)}–${g.high.toFixed(3)} million boe/day` });
  if (fy25 !== null) metrics.push({ label: 'Oil and gas production · FY 2025 (rounded, combined basis)', value: `approximately ${fy25.toFixed(1)} million boe/day` });
  return finalize(q, {
    answerType: 'factual',
    answer:
      `Reported upstream production was ${fmtNum(v)} thousand boe/day (2.220 million boe/day) in Q3 2026.` +
      (g ? ` This sits inside BP’s FY2026 guidance range of ${g.low.toFixed(3)}–${g.high.toFixed(3)} million boe/day, which is kept as a range.` : '') +
      (fy25 !== null && fy24 !== null ? ` FY2025 reported oil and gas production was approximately ${fy25.toFixed(1)} million boe/day on a combined subsidiaries and equity-accounted basis (FY2024: approximately ${fy24.toFixed(1)}).` : '') +
      ' The 2% a year production growth target applies to 2027–2030 and is forward-looking guidance, not an achieved result.',
    reportingPeriod: 'Q3 2026; FY 2026 guidance; FY 2025',
    metrics,
    evidence: [evFromPassage('ps-q3-operations'), fQ3 ? evFromFact(fQ3) : null, findFact(facts, 'guidance_2026_production', 'FY 2026') ? evFromFact(findFact(facts, 'guidance_2026_production', 'FY 2026')!) : null, evFromPassage('ps-strat-targets-operational')],
    limitations: ['Guidance ranges are presented as ranges, never as midpoint forecasts.', 'FY2025 production is disclosed on a combined basis and rounded to one decimal place.', SNAPSHOT_NOTE],
    followUps: ['What are BP’s operational targets for 2027–2030?', 'Compare Q3 2026 operating cash flow with Q3 2025'],
    actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
  });
}

function handleReliability(q: string, facts: FactRecord[]): AssistantResponse | null {
  const rQ3 = findFact(facts, 'upstream_plant_reliability', 'Q3 2026');
  const rQ2 = findFact(facts, 'upstream_plant_reliability', 'Q2 2026');
  const aQ3 = findFact(facts, 'refining_availability', 'Q3 2026');
  const aQ2 = findFact(facts, 'refining_availability', 'Q2 2026');
  const rFY = findFact(facts, 'upstream_plant_reliability', 'FY 2025');
  const aFY = findFact(facts, 'refining_availability', 'FY 2025');
  const r1 = factNumber(rQ3);
  const r2 = factNumber(rQ2);
  const a1 = factNumber(aQ3);
  const a2 = factNumber(aQ2);
  if (r1 === null || r2 === null || a1 === null || a2 === null) return null;
  const dr = r1 - r2;
  const da = a1 - a2;
  const fyText = rFY && aFY ? ` FY2025 actuals were ${factNumber(rFY)}% upstream and ${factNumber(aFY)}% refining.` : '';
  return finalize(q, {
    answerType: 'factual',
    answer:
      `In Q3 2026, upstream plant reliability was ${r1.toFixed(1)}% compared with ${r2.toFixed(1)}% in Q2 2026 (${dr >= 0 ? '+' : '−'}${Math.abs(dr).toFixed(1)} percentage points), and refining availability was ${a1.toFixed(1)}% compared with ${a2.toFixed(1)}% (${da >= 0 ? '+' : '−'}${Math.abs(da).toFixed(1)} percentage points).` +
      fyText +
      ' BP’s target of around 96% every year applies to 2027–2030, so these actuals do not mean the target has been achieved.',
    reportingPeriod: 'Q3 2026 vs Q2 2026; FY 2025',
    metrics: [
      { label: 'Upstream plant reliability · Q3 2026', value: `${r1.toFixed(1)}%`, comparison: `Q2 2026: ${r2.toFixed(1)}%` },
      { label: 'Refining availability · Q3 2026', value: `${a1.toFixed(1)}%`, comparison: `Q2 2026: ${a2.toFixed(1)}%` },
      ...(rFY ? [{ label: 'Upstream plant reliability · FY2025', value: `${factNumber(rFY)}%` }] : []),
      ...(aFY ? [{ label: 'Refining availability · FY2025', value: `${factNumber(aFY)}%` }] : []),
    ],
    evidence: [evFromPassage('ps-q3-operations'), rQ3 ? evFromFact(rQ3) : null, rQ2 ? evFromFact(rQ2) : null, aQ3 ? evFromFact(aQ3) : null, aQ2 ? evFromFact(aQ2) : null, evFromPassage('ps-strat-targets-operational')],
    calculation: `Upstream: ${r1} − ${r2} = ${dr >= 0 ? '+' : ''}${dr.toFixed(1)} percentage points. Refining: ${a1} − ${a2} = ${da >= 0 ? '+' : ''}${da.toFixed(1)} percentage points.`,
    limitations: ['Reliability and availability are percentages: changes are expressed in percentage points, not percent.', 'The ~96% target covers 2027–2030 only.', SNAPSHOT_NOTE],
    followUps: ['What are BP’s operational targets for 2027–2030?', 'What is BP’s 2026 production guidance?'],
  });
}

function handleEmissionsFacts(q: string, facts: FactRecord[]): AssistantResponse | null {
  const mentionsMethane = /methane/.test(q);
  const mentionsBoundary = /boundary|methodology|operational control|intensity|scope 3/.test(q);
  const mentionsTarget = /target|2030|goal|aim|net zero/.test(q);
  if (mentionsMethane && !/emission/.test(q)) {
    const m25 = findFact(facts, 'methane_intensity', 'FY 2025');
    const m24 = findFact(facts, 'methane_intensity', 'FY 2024');
    const m19 = findFact(facts, 'methane_intensity', 'FY 2019 baseline');
    if (!m25 || !m19) return null;
    const a = factNumber(m25)!;
    const b = factNumber(m19)!;
    return finalize(q, {
      answerType: 'factual',
      answer: `Methane intensity was ${a}% in 2025, down from ${b}% in 2019${m24 ? ` and ${factNumber(m24)}% in 2024` : ''}. Methane intensity is reported as a percentage, not as tonnes of methane.`,
      reportingPeriod: 'FY 2025 vs FY 2019 baseline',
      metrics: [
        { label: 'Methane intensity · FY 2025', value: `${a}%` },
        ...(m24 ? [{ label: 'Methane intensity · FY 2024', value: `${factNumber(m24)}%` }] : []),
        { label: 'Methane intensity · FY 2019 baseline', value: `${b}%` },
      ],
      evidence: [evFromPassage('ps-esg-emissions'), evFromFact(m25), evFromFact(m19)],
      limitations: ['Methane intensity is a ratio reported by BP; it is not an absolute emissions quantity and is never added to absolute emissions.', SNAPSHOT_NOTE],
      followUps: ['How do FY2025 operational emissions compare with the 2019 baseline?'],
    });
  }
  if (mentionsBoundary) {
    const p = passageById('ps-esg-methodology');
    if (!p) return null;
    return finalize(q, {
      answerType: 'factual',
      answer:
        'BP’s reported operational emissions cover Scope 1 and Scope 2 (market-based) on a CO2e basis within the operational control boundary. BP adjusted its operational control boundary in 2025; the change had less than 1% impact on reported operational emissions for 2025. Intensity percentages are never added to absolute emissions, and asset-level emissions are not inferred from group totals. Lifecycle emissions of sold products are reported separately and are not part of the operational total.',
      reportingPeriod: 'FY 2025',
      evidence: [evFromPassage('ps-esg-methodology'), evFromPassage('ps-esg-emissions')],
      limitations: ['Operational emissions only; this is not a full lifecycle assessment.', 'The boundary adjustment reduces strict like-for-like comparability by less than 1% for 2025.'],
      followUps: ['How do FY2025 operational emissions compare with the 2019 baseline?', 'Emissions target progress'],
    });
  }
  const e25 = factNumber(findFact(facts, 'operational_scope12_emissions', 'FY 2025'));
  const e24 = factNumber(findFact(facts, 'operational_scope12_emissions', 'FY 2024'));
  const e19 = factNumber(findFact(facts, 'operational_scope12_emissions', 'FY 2019 baseline'));
  if (e25 === null || e24 === null || e19 === null) return null;
  const f25 = findFact(facts, 'operational_scope12_emissions', 'FY 2025')!;
  const f24 = findFact(facts, 'operational_scope12_emissions', 'FY 2024')!;
  const f19 = findFact(facts, 'operational_scope12_emissions', 'FY 2019 baseline')!;
  const pub = factNumber(findFact(facts, 'emissions_reduction_vs_2019', 'FY 2025'));
  const yoy = computeChange(e25, e24);
  const calcReduction = 1 - e25 / e19;
  const p45 = calcReduction / 0.45;
  const p50 = calcReduction / 0.5;
  const targetSentence = mentionsTarget
    ? ` Against BP’s target of a 45–50% reduction by 2030 versus 2019, the calculated reduction achieved so far equals ${fmtPct(p45, 0)} of the 45% goal and ${fmtPct(p50, 0)} of the 50% goal.`
    : ` For context, BP’s target is a 45–50% reduction by 2030 against 2019.`;
  return finalize(q, {
    answerType: 'factual',
    answer:
      `Operational Scope 1 and 2 emissions were ${e25.toFixed(1)} MtCO2e in FY2025, compared with ${e24.toFixed(1)} MtCO2e in FY2024 (${yoy.absolute >= 0 ? 'an increase' : 'a decrease'} of ${Math.abs(yoy.absolute).toFixed(1)} MtCO2e, ${fmtSignedPct(yoy.pct)}) and ${e19.toFixed(1)} MtCO2e in the 2019 baseline. ` +
      `That is a calculated reduction of ${fmtPct(calcReduction, 2)} against 2019; BP published approximately ${pub ?? 37}%.` +
      targetSentence,
    reportingPeriod: 'FY 2025 vs FY 2024 and FY 2019 baseline',
    metrics: [
      { label: 'Operational Scope 1 and 2 emissions · FY 2025', value: `${e25.toFixed(1)} MtCO2e` },
      { label: '· FY 2024', value: `${e24.toFixed(1)} MtCO2e`, comparison: `${fmtSignedPct(yoy.pct)} year on year` },
      { label: '· FY 2019 baseline', value: `${e19.toFixed(1)} MtCO2e` },
      { label: 'Reduction vs 2019 (EDI calculation)', value: fmtPct(calcReduction, 2), comparison: `Published: approximately ${pub ?? 37}%` },
      { label: 'Target (guidance, not achieved)', value: '45–50% reduction by 2030 vs 2019', comparison: `${fmtPct(p45, 0)}–${fmtPct(p50, 0)} of the goal reached` },
    ],
    evidence: [evFromPassage('ps-esg-emissions'), evFromFact(f25), evFromFact(f24), evFromFact(f19), evFromPassage('ps-strat-targets-operational')],
    calculation: `Year on year: ${e25.toFixed(1)} − ${e24.toFixed(1)} = ${yoy.absolute >= 0 ? '+' : ''}${yoy.absolute.toFixed(1)} MtCO2e (${fmtSignedPct(yoy.pct)}). Against 2019: 1 − ${e25.toFixed(1)} ÷ ${e19.toFixed(1)} = ${fmtPct(calcReduction, 2)}. Progress: ${fmtPct(calcReduction, 2)} ÷ 45% = ${fmtPct(p45, 0)}; ÷ 50% = ${fmtPct(p50, 0)}.`,
    limitations: [
      'Operational Scope 1 and 2 emissions only (market-based Scope 2, CO2e basis). Not lifecycle emissions of sold products.',
      'Absolute emissions are never combined with intensity metrics.',
      'The 2025 operational control boundary was adjusted with less than 1% impact on 2025 reported emissions.',
      'The latest operational emissions data is annual (FY2025); no quarterly emissions figure is disclosed in the loaded snapshot.',
      SNAPSHOT_NOTE,
    ],
    followUps: ['What is the difference between the FY2025 ROACE and the 2030 target?', 'What are BP’s operational targets for 2027–2030?'],
    actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
  });
}

function handleRoace(q: string, facts: FactRecord[]): AssistantResponse | null {
  const old = factNumber(findFact(facts, 'roace', 'FY 2025'));
  const base = factNumber(findFact(facts, 'baseline_roace_broader_2025', 'FY 2025 (broader definition)'));
  const fOld = findFact(facts, 'roace', 'FY 2025');
  const fBase = findFact(facts, 'baseline_roace_broader_2025', 'FY 2025 (broader definition)');
  if (old === null || base === null) return null;
  return finalize(q, {
    answerType: 'guidance',
    answer:
      `There are two ROACE numbers in the loaded disclosures and they are not comparable. FY2025 ROACE reported in the Annual Report under the prior definition was ${old.toFixed(1)}%. In the 15 December 2026 strategy update BP set a broader-definition baseline of ${base}% for 2025 and a target of above 15% by 2030. ` +
      `The broader definition includes lease liabilities and goodwill in capital employed, so ${old.toFixed(1)}% must not be compared directly with the above-15%-by-2030 target. The EDI strategy tracker therefore marks ROACE progress as “not comparable” rather than calculating a gap.`,
    reportingPeriod: 'FY 2025 vs target to 2030',
    metrics: [
      { label: 'FY2025 ROACE (prior definition, reported)', value: `${old.toFixed(1)}%`, comparison: 'Not comparable with the target' },
      { label: '2025 baseline (broader definition)', value: `${base}%` },
      { label: 'Target (guidance, not achieved)', value: 'Above 15% by 2030' },
    ],
    evidence: [fOld ? evFromFact(fOld) : null, fBase ? evFromFact(fBase) : null, evFromPassage('ps-strat-definitions'), evFromPassage('ps-strat-targets-financial')],
    limitations: ['Methodology change: ROACE is not comparable across definitions.', 'The target is forward-looking guidance and is not an achieved result.', SNAPSHOT_NOTE],
    followUps: ['Which BP targets relate to capital discipline?', 'What are BP’s 2027 targets and guidance?'],
    actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
  });
}

function handleSegments(q: string, facts: FactRecord[]): AssistantResponse | null {
  const segs = ['Gas & low carbon energy', 'Oil production & operations', 'Customers & products'];
  const rows = segs.map((seg) => {
    const cur = findFact(facts, 'segment_underlying_rc_ebit', 'Q3 2026', (f) => f.segment === seg);
    const prev = findFact(facts, 'segment_underlying_rc_ebit', 'Q2 2026', (f) => f.segment === seg);
    return { seg, cur, prev };
  });
  if (rows.some((r) => !r.cur)) return null;
  const parts = rows.map((r) => `${r.seg} approximately ${fmtUsdM(factNumber(r.cur!)!)} in Q3 2026${r.prev ? ` (Q2 2026: approximately ${fmtUsdM(factNumber(r.prev)!)}; rounded)` : ''}`);
  return finalize(q, {
    answerType: 'guidance',
    answer:
      `Through 31 December 2026 BP reports three operating segments. Underlying RC profit before interest and tax for Q3 2026, as rounded disclosures: ${parts.join('; ')}. ` +
      'These segment measures are on a different basis from group measures and are not summed here to derive group underlying RC profit. ' +
      'From 1 January 2027 BP’s disclosed operating segments are Upstream and Downstream. Historical segment figures are not automatically restated into the new structure, so EDI keeps the v2026 taxonomy for 2026 periods and the v2027 taxonomy for 2027 onwards without auto restatement.',
    reportingPeriod: 'Q3 2026 (v2026.3 three-segment taxonomy); change effective 1 January 2027',
    metrics: rows.flatMap((r) => [
      { label: `${r.seg} · Q3 2026 (rounded)`, value: `approx. ${fmtUsdM(factNumber(r.cur!)!)}`, ...(r.prev ? { comparison: `Q2 2026: approx. ${fmtUsdM(factNumber(r.prev)!)}` } : {}) },
    ]),
    evidence: [evFromPassage('ps-q3-segments'), evFromPassage('ps-q3-taxonomy'), ...rows.map((r) => (r.cur ? evFromFact(r.cur) : null))],
    limitations: [
      'Segment disclosures are rounded (to USD 0.1 billion) and on a different basis from group measures; they are never summed to group measures or converted into margins using group revenue.',
      'Versioned taxonomy: three segments through 2026; Upstream and Downstream from 1 January 2027. No auto restatement of historical figures.',
      SNAPSHOT_NOTE,
    ],
    followUps: ['Compare Q3 2026 underlying RC profit with Q3 2025', 'Which BP targets relate to capital discipline?'],
  });
}

function handleTangguh(q: string): AssistantResponse | null {
  const p = passageById('ps-sust-tangguh');
  if (!p) return null;
  return finalize(q, {
    answerType: 'factual',
    answer:
      'Public sustainability reporting describes methane measurement and operational emissions-reduction work at Tangguh LNG in Indonesia. No asset-level emissions figure for Tangguh is disclosed in the loaded snapshot, so EDI does not estimate one. Asset-level capital expenditure is likewise not publicly disclosed.',
    reportingPeriod: 'FY 2025',
    evidence: [evFromPassage('ps-sust-tangguh'), evFromPassage('ps-esg-methodology')],
    limitations: ['No asset-level emissions or capital expenditure figure is available in the loaded public dataset.', SNAPSHOT_NOTE],
    followUps: ['How do FY2025 operational emissions compare with the 2019 baseline?', 'What is the status of BP’s public assets?'],
  });
}

function handlePublicAsset(q: string, facts: FactRecord[]): AssistantResponse | null {
  const stop = new Set(['lng', 'the', 'and', 'gas', 'oil', 'plant', 'park', 'energy', 'north', 'south', 'field', 'hub', 'project']);
  const generic = new Set(['solar', 'wind', 'battery', 'storage', 'charging', 'network', 'cluster', 'corridor', 'link', 'utility', 'offshore', 'onshore', 'refinery', 'hydrogen', 'carbon', 'capture', 'power', 'lubricants', 'blending', 'plant', 'venture', 'integrated']);
  let best: { asset: (typeof PUBLIC_ASSETS)[number]; score: number } | null = null;
  for (const a of PUBLIC_ASSETS) {
    const name = a.name.toLowerCase();
    let score = 0;
    if (q.includes(name)) {
      score = 10;
    } else {
      const tokens = name.split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !stop.has(t));
      const distinctive = tokens.filter((t) => !generic.has(t));
      const hits = tokens.filter((t) => new RegExp(`\\b${t}\\b`).test(q));
      const distinctiveHits = distinctive.filter((t) => new RegExp(`\\b${t}\\b`).test(q));
      if (distinctive.length > 0 && distinctiveHits.length === 0) score = 0;
      else score = hits.length + distinctiveHits.length;
    }
    if (score > 0 && (!best || score > best.score)) best = { asset: a, score };
  }
  if (!best) return null;
  const a = best.asset;
  const s = sourceById(a.sourceId);
  const fCapex = findFact(facts, 'unknown_project_capex', 'Latest');
  return finalize(q, {
    answerType: 'factual',
    answer:
      `${a.name} (${a.countryOrRegion}) — ${a.assetType}. Status: ${a.status} as of ${a.statusAsOf}. Ownership: ${a.ownership}${a.operatedBy ? `; operated by ${a.operatedBy}` : ''}${a.interestDisclosed ? `; interest: ${a.interestDisclosed}` : ''}. ${a.summary} Asset-level capital expenditure: ${a.capexDisclosure}.` +
      (a.approximateLocation ? ' The map marker is an approximate regional location, not a verified site coordinate.' : '') +
      (a.status === 'Divestment pending' ? ' This transaction is pending: EDI will not mark it complete until an authorized public source confirms completion.' : ''),
    reportingPeriod: `Status as of ${a.statusAsOf}`,
    metrics: [
      { label: 'Status', value: a.status, comparison: `as of ${a.statusAsOf}` },
      { label: 'Asset type', value: a.assetType },
      { label: 'Location', value: a.countryOrRegion, comparison: a.approximateLocation ? 'approximate marker' : 'site coordinates' },
      { label: 'Capital expenditure', value: a.capexDisclosure },
    ],
    evidence: [evFromSource(a.sourceId, `Public asset registry — ${a.name}`, `as of ${a.statusAsOf}`), fCapex ? evFromFact(fCapex) : null],
    limitations: [
      'Public asset registry is separate from the synthetic demonstration portfolio.',
      ...(a.approximateLocation ? ['Location marker is approximate and flagged as such on the map.'] : []),
      'Status is as of the cited disclosure date and may have changed since.',
      SNAPSHOT_NOTE,
    ],
    followUps: ['What is the status of Castrol?', 'What are BP’s plan price assumptions?'],
    actions: [{ label: 'Open public asset map', route: '/?mode=public' }],
  });
}

// ---------------------------------------------------------------------------
// Strategy, guidance, prices, sensitivities
// ---------------------------------------------------------------------------

function handleStrategy(q: string, facts: FactRecord[]): AssistantResponse | null {
  const capital = /capital discipline|capital allocation|capital framework|shareholder return|buyback|buy-back|dividend|irr|hurdle|sustaining capex|cost base|capital expenditure frame|capital frame/.test(q);
  const targets = /target|goal|commit|2030|2027|operational target|financial target/.test(q);
  const general = /strategy|strategic|priorit|pillar|simpler|stronger|outlook update/.test(q);
  if (!capital && !targets && !general) return null;
  const factsUsed: FactRecord[] = [];
  const add = (metricId: string, period: string) => {
    const f = findFact(facts, metricId, period);
    if (f) factsUsed.push(f);
  };

  if (capital) {
    add('target_sustaining_capex', 'Through the cycle');
    add('target_growth_investment', 'Annual');
    add('target_irr_hurdle', 'Strategy update 15 Dec 2026');
    add('target_dividend_growth', 'Annual');
    add('target_buyback', 'Framework');
    add('target_underlying_opex', 'By 2030 vs 2025');
    add('guidance_2027_2030_capex_frame', '2027–2030');
    const growth = rangeOf(findFact(facts, 'target_growth_investment', 'Annual'));
    return finalize(q, {
      answerType: 'guidance',
      answer:
        'BP’s capital discipline framework, published on 15 December 2026, commits to: around $12 billion of annual sustaining capex through the cycle; disciplined growth investment of around $1–3 billion per year sanctioned only where it represents the best use of capital; an IRR hurdle of at least 15% underpinning investment decisions; a dividend with an expected annual increase of at least 4% per ordinary share; and share buybacks at a minimum of $2 billion per year once adjusted gearing is within its 15–25% target range. ' +
        'The cost base is expected to fall around 30%, from $22 billion in 2025 to approximately $16 billion by 2030 (underlying operating expenditure around $6 billion lower than 2025). The 2027–2030 group capital expenditure frame is USD 13–15 billion annually. ' +
        'These are published intentions, targets and expectations — forward-looking guidance, not achieved results and not commitments to any specific project. The capital expenditure frame covers the whole group and is not a discretionary budget.',
      reportingPeriod: 'Strategy and Outlook Update, 15 December 2026',
      metrics: [
        { label: 'Sustaining capex', value: 'around $12bn per year', comparison: 'through the cycle' },
        { label: 'Growth investment', value: growth ? `around $${growth.low / 1000}–${growth.high / 1000}bn per year` : 'around $1–3bn per year', comparison: 'IRR hurdle at least 15%' },
        { label: 'Dividend growth expectation', value: 'at least 4% per year', comparison: 'per ordinary share' },
        { label: 'Buybacks', value: 'minimum $2bn per year', comparison: 'when adjusted gearing is 15–25%' },
        { label: 'Cost base', value: 'from $22bn (2025) to ~$16bn by 2030', comparison: 'around 30% lower' },
        { label: 'Capex frame 2027–2030', value: 'USD 13–15bn annually', comparison: 'group level, not discretionary' },
      ],
      evidence: [evFromPassage('ps-strat-capital'), evFromPassage('ps-strat-targets-financial'), ...factsUsed.map(evFromFact)],
      limitations: [
        'All items are forward-looking guidance or targets, not achieved results.',
        'Buybacks and dividends are subject to board discretion and approval; buybacks depend on adjusted gearing being within 15–25%.',
        'The group capital expenditure frame is not a discretionary budget and implies nothing about funds available to any project.',
        SNAPSHOT_NOTE,
      ],
      followUps: ['What are the financial targets for 2030?', 'What are BP’s plan price assumptions?', 'What is the difference between the FY2025 ROACE and the 2030 target?'],
      actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
    });
  }

  if (targets) {
    add('target_adjusted_eps_cagr', '2025–2030');
    add('target_adjusted_fcf_cagr', '2025–2030');
    add('target_roace_2030', 'By 2030');
    add('baseline_roace_broader_2025', 'FY 2025 (broader definition)');
    add('target_adjusted_gearing', 'Through the cycle');
    add('target_reliability_availability', '2027–2030');
    add('target_upstream_production_growth', '2027–2030');
    add('target_underlying_opex', 'By 2030 vs 2025');
    add('target_emissions_reduction_2030', 'By 2030 vs 2019');
    return finalize(q, {
      answerType: 'guidance',
      answer:
        'BP’s 15 December 2026 strategy update set four financial and four operational targets, all forward-looking. Financial: adjusted EPS compound annual growth above 10% a year (2025–2030); adjusted free cash flow compound annual growth around 10% a year (2025–2030, updated definition from Q1 2027); ROACE on a broader definition above 15% by 2030 versus 11% in 2025; adjusted gearing of 15–25% through the cycle versus 50% at end-2025. ' +
        'Operational: upstream plant reliability and refining availability around 96% every year 2027–2030; upstream production growth of 2% a year 2027–2030 versus a decline of around 1% a year like-for-like 2025–2027; underlying operating expenditure around $6 billion lower than 2025 to around $16 billion by 2030; Scope 1 and 2 operated emissions 45–50% lower by 2030 than in 2019. ' +
        'None of these is an achieved result. The only target for which the loaded snapshot supports a comparable progress calculation is the emissions reduction (see Strategy Intelligence).',
      reportingPeriod: 'Targets set 15 December 2026; horizons to 2030',
      metrics: [
        { label: 'Adjusted EPS CAGR 2025–2030', value: '>10% a year', comparison: 'target' },
        { label: 'Adjusted FCF CAGR 2025–2030', value: '~10% a year', comparison: 'target; definition updated from Q1 2027' },
        { label: 'ROACE (broader definition)', value: '>15% by 2030', comparison: '2025 baseline 11%; 13.9% FY2025 reported ROACE uses the old definition' },
        { label: 'Adjusted gearing', value: '15–25% through the cycle', comparison: '50% at end-2025' },
        { label: 'Reliability and availability', value: '~96% every year, 2027–2030', comparison: 'target period starts 2027' },
        { label: 'Upstream production growth', value: '2% a year, 2027–2030', comparison: 'vs ~−1% a year like-for-like 2025–2027' },
        { label: 'Underlying opex', value: '~$6bn lower than 2025, to ~$16bn by 2030', comparison: 'target' },
        { label: 'Operational emissions', value: '45–50% reduction by 2030 vs 2019', comparison: 'baseline 54.5 MtCO2e (2019); 34.3 in FY2025' },
      ],
      evidence: [evFromPassage('ps-strat-targets-financial'), evFromPassage('ps-strat-targets-operational'), ...factsUsed.map(evFromFact)],
      limitations: [
        'Targets and guidance, not achieved results. Do not present any of them as delivered.',
        'ROACE and adjusted free cash flow definitions were revised; they are not comparable with the 2027 targets announced in 2025.',
        'Only the emissions target has comparable actuals enabling a progress calculation; other targets are shown without progress percentages.',
        SNAPSHOT_NOTE,
      ],
      followUps: ['Which BP targets relate to capital discipline?', 'How do FY2025 operational emissions compare with the 2019 baseline?'],
      actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
    });
  }

  // General strategy direction
  return finalize(q, {
    answerType: 'guidance',
    answer:
      'BP’s Strategy and Outlook Update of 15 December 2026 positions BP as a more resilient integrated oil and gas company: strengthening Upstream, Downstream and Trading; improving performance and cost discipline; simplifying the portfolio; maintaining disciplined investment; strengthening the balance sheet; and prioritising shareholder value per share. ' +
      'Key published elements include a cost base reduction of around 30% by 2030 (from $22 billion in 2025 to approximately $16 billion), divesting Upstream barrels earning about $4/bbl and replacing them with barrels expected to earn around $17/bbl, and four financial plus four operational targets for 2030. Plan price assumptions are Brent $70/bbl, Henry Hub $2.8/mmBtu, NBP $14/mmBtu and a refining indicator margin of $15/bbl, all in 2025 real terms.',
    reportingPeriod: 'Strategy and Outlook Update, 15 December 2026',
    evidence: [evFromPassage('ps-strat-ceo'), evFromPassage('ps-strat-capital'), evFromPassage('ps-strat-targets-financial'), evFromPassage('ps-strat-prices')],
    limitations: ['This summarises published strategy statements and forward-looking targets; it is not an assessment of delivery.', SNAPSHOT_NOTE],
    followUps: ['Which BP targets relate to capital discipline?', 'What are the financial targets for 2030?', 'What are BP’s plan price assumptions?'],
    actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
  });
}

function handleGuidance(q: string, facts: FactRecord[]): AssistantResponse | null {
  if (!/guidance|outlook|guide\b/.test(q)) return null;
  if (/sensitivity|sensitivities|rule of thumb/.test(q)) return null;
  const g26 = [
    ['guidance_2026_production', 'FY 2026'],
    ['guidance_2026_throughput', 'FY 2026'],
    ['guidance_2026_capex', 'FY 2026'],
    ['guidance_2026_dh_trust', 'FY 2026'],
    ['guidance_2026_dda', 'FY 2026'],
    ['guidance_2026_tax_rate', 'FY 2026'],
    ['guidance_2026_divestment_proceeds', 'FY 2026'],
  ] as const;
  const g27 = [
    ['guidance_2027_capex', 'FY 2027'],
    ['guidance_2027_dda', 'FY 2027'],
    ['guidance_2027_tax_rate', 'FY 2027'],
    ['guidance_2027_finance_costs', 'FY 2027'],
    ['guidance_2027_divestment_proceeds', 'FY 2027'],
    ['guidance_eps_2025_2027', '2025–2027'],
    ['guidance_2027_2030_capex_frame', '2027–2030'],
  ] as const;
  const used: FactRecord[] = [];
  const metrics: AssistantMetric[] = [];
  const show2026 = !/2027/.test(q) || /2026/.test(q);
  const show2027 = !/2026/.test(q) || /2027/.test(q);
  const fmtUnit = (f: FactRecord): string => {
    const r = rangeOf(f);
    if (typeof f.value === 'string') return f.value;
    if (r) {
      if (f.unit === 'USD million') return `USD ${fmtNum(r.low / 1000, 1)}–${fmtNum(r.high / 1000, 1)} billion`;
      return `${fmtNum(r.low, f.unit === '%' ? 0 : 3)}–${fmtNum(r.high, f.unit === '%' ? 0 : 3)} ${f.unit}`;
    }
    if (typeof f.value === 'number' && f.unit === 'USD million') return `USD ${fmtNum(f.value / 1000, 1)} billion`;
    return `${String(f.value)} ${f.unit}`;
  };
  if (show2026) {
    for (const [mid, per] of g26) {
      const f = findFact(facts, mid, per);
      if (f) {
        used.push(f);
        metrics.push({ label: `${f.metricName} · FY 2026`, value: fmtUnit(f) });
      }
    }
  }
  if (show2027) {
    for (const [mid, per] of g27) {
      const f = findFact(facts, mid, per);
      if (f) {
        used.push(f);
        metrics.push({ label: `${f.metricName} · ${per}`, value: fmtUnit(f) });
      }
    }
  }
  if (used.length === 0) return null;
  return finalize(q, {
    answerType: 'guidance',
    answer:
      'BP’s published full-year guidance, issued with the 15 December 2026 update, is summarised in the metrics. FY2026: reported upstream production 2.210–2.240 million boe/day; refinery throughput 1.390–1.400 million barrels/day; capital expenditure USD 13.5–14.0 billion excluding approximately USD 5.7 billion of Deepwater Horizon Trust funding; DD&A USD 17.0–17.5 billion; underlying effective tax rate 31–34%; divestment and other proceeds approximately USD 9 billion. ' +
      'FY2027: capital expenditure approximately USD 14–15 billion; DD&A USD 15–16 billion; adjusted effective tax rate 35–40%; underlying net finance costs approximately USD 3 billion; divestment and other proceeds up to USD 6 billion; adjusted EPS growth more than 10% for 2025–2027 at USD 70/bbl Brent in 2025 real terms. The 2027–2030 capital expenditure frame is USD 13–15 billion annually. ' +
      'Ranges are kept as ranges and are not converted into single-point forecasts. Guidance is forward-looking and is not a reported result.',
    reportingPeriod: 'FY 2026 and FY 2027 guidance; 2027–2030 capex frame',
    metrics,
    evidence: [evFromPassage('ps-guid-2026'), evFromPassage('ps-guid-2027'), ...used.map(evFromFact)],
    limitations: [
      'Guidance, not reported actuals. Ranges are preserved as ranges.',
      'FY2026 capex guidance excludes approximately USD 5.7 billion of Deepwater Horizon Trust funding.',
      'The 2025–2027 adjusted EPS growth guidance is a two-year measure using BP’s stated definition; do not confuse it with the 2025–2030 CAGR target.',
      SNAPSHOT_NOTE,
    ],
    followUps: ['What are BP’s plan price assumptions?', 'What are the limitations of the published Brent sensitivity?'],
    actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
  });
}

function sensitivityBlock(facts: FactRecord[]): { text: string; rows: AssistantMetric[]; used: FactRecord[] } {
  const defs: Array<[string, string]> = [
    ['sensitivity_2026_brent', 'Brent: ±USD 1/bbl ≈ '],
    ['sensitivity_2026_hh', 'Henry Hub: ±USD 0.10/mmBtu ≈ '],
    ['sensitivity_2026_nbp', 'NBP: ±USD 0.10/mmBtu ≈ '],
    ['sensitivity_2026_rim', 'Refining indicator margin: ±USD 1/bbl ≈ '],
  ];
  const rows: AssistantMetric[] = [];
  const used: FactRecord[] = [];
  const parts: string[] = [];
  for (const [mid, prefix] of defs) {
    const f = findFact(facts, mid, 'FY 2026 rule of thumb');
    if (f && typeof f.value === 'number') {
      used.push(f);
      rows.push({ label: f.metricName, value: `USD ${f.value} million per ${unitChangeOf(mid)}`, comparison: 'FY 2026 rule of thumb only' });
      parts.push(`${prefix}USD ${f.value} million`);
    }
  }
  return { text: parts.join('; '), rows, used };
}

function unitChangeOf(metricId: string): string {
  if (metricId === 'sensitivity_2026_brent') return 'USD 1/bbl';
  if (metricId === 'sensitivity_2026_rim') return 'USD 1/bbl';
  return 'USD 0.10/mmBtu';
}

const SENS_LIMITATIONS = [
  'The published sensitivities are FY2026 rules of thumb for the earnings measure specified in BP’s guidance. They are not universal sensitivities.',
  'Do not apply them to 2027, 2030 or any other year, and do not treat them as exact linear forecasts.',
  'Do not extrapolate large price changes without a warning: a linear rule of thumb is unreliable far from the assumption.',
  'These are sensitivities of a BP earnings measure — not free cash flow, not NPV, and not EDI portfolio results.',
  SNAPSHOT_NOTE,
];

function handleSensitivity(q: string, facts: FactRecord[]): AssistantResponse | null {
  if (!/sensitivity|sensitivities|rule of thumb/.test(q)) return null;
  const block = sensitivityBlock(facts);
  if (!block.text) return null;
  return finalize(q, {
    answerType: 'guidance',
    answer:
      `BP’s published 2026 earnings sensitivities are rules of thumb: ${block.text}. They are provided for FY2026 only, for the earnings measure specified in BP’s guidance. ` +
      'Limitations: they are not universal sensitivities; they should not be applied to 2027 or 2030; they are not exact linear forecasts; large price moves require explicit warnings before any indicative arithmetic; and they are not free-cash-flow or NPV sensitivities.',
    reportingPeriod: 'FY 2026 rules of thumb',
    metrics: block.rows,
    evidence: [evFromPassage('ps-guid-sensitivities'), ...block.used.map(evFromFact)],
    limitations: SENS_LIMITATIONS,
    followUps: ['What are BP’s plan price assumptions?', 'What happens if capital costs rise by 15% for Northstar?'],
  });
}

function handlePlanPricesOrHypothetical(q: string, facts: FactRecord[]): AssistantResponse | null {
  const hypothetical = /what if|if brent|falls? to|drops? to|rises? to|at \$?\d+|falls? by|rises? by|drops? by|decline|\b(?:rise|rises|rising|fall|falls|falling|drop|drops|dropping)\b|would\b.*\bdo\b/.test(q);
  const brentFact = findFact(facts, 'sensitivity_2026_brent', 'FY 2026 rule of thumb');
  const brentPerUnit = factNumber(brentFact) ?? 180;

  if (/brent/.test(q) && hypothetical) {
    if (/2027|2028|2029|2030|long[- ]term|five years|decade/.test(q) && !/2026/.test(q)) {
      return limitation(
        q,
        'The published Brent sensitivity is a 2026 rule of thumb only and cannot be applied to 2027 or later years. Earlier in the session I noted the limitation; EDI does not extrapolate the 2026 sensitivity beyond 2026 or build a multi-year price forecast.',
        {
          answerType: 'guidance',
          limitations: SENS_LIMITATIONS,
          evidence: [evFromPassage('ps-guid-sensitivities'), brentFact ? evFromFact(brentFact) : null],
          followUps: ['What are the limitations of the published Brent sensitivity?', 'What are BP’s plan price assumptions?'],
        },
      );
    }
    let m = q.match(/brent[^.]*?(?:to|at|=)\s*\$?\s*(\d+(?:\.\d+)?)/);
    if (!m) m = q.match(/\$\s*(\d+(?:\.\d+)?)\s*(?:\/?bbl|a barrel|per barrel|brent)/);
    if (!m) m = q.match(/by\s*\$?\s*(\d+(?:\.\d+)?)/);
    if (m) {
      const num = parseFloat(m[1]);
      const isBy = /by\s*\$?\s*(\d+(?:\.\d+)?)/.test(q) && !/to\s*\$?\s*\d/.test(q);
      const delta = isBy ? (/falls?|drops?|decline|lower/.test(q) ? -num : num) : num - 70;
      const indicative = delta * brentPerUnit;
      const absDelta = Math.abs(delta);
      const warning =
        absDelta > 20
          ? ` Caution: a move of ${absDelta.toFixed(0)} USD/bbl is outside ±20 USD/bbl (about ±29%) around BP’s USD 70/bbl plan assumption. That is beyond the range where a linear rule of thumb is meaningful, so the number below is indicative only and should not be relied on.`
          : absDelta > 10
            ? ` Caution: this move is ${absDelta.toFixed(0)} USD/bbl, more than 10 USD/bbl. The rule of thumb is approximate and becomes less reliable further from the assumption.`
            : '';
      const direction = delta >= 0 ? 'higher' : 'lower';
      return finalize(q, {
        answerType: 'guidance',
        answer:
          `Indicative 2026-only arithmetic using BP’s published rule of thumb (Brent ±USD 1/bbl ≈ USD ${brentPerUnit} million of the specified FY2026 earnings measure). Against BP’s USD 70/bbl plan assumption for 2025 real terms, a move of ${delta >= 0 ? '+' : '−'}USD ${absDelta.toFixed(2)}/bbl implies roughly ${indicative >= 0 ? '+' : '−'}USD ${fmtNum(Math.abs(indicative), 0)} million of that earnings measure for FY2026.${warning} ` +
          'This is not an EDI forecast, not a market price view, not free cash flow and not NPV. BP’s plan price is a planning assumption, not a market observation; EDI holds no live market price feed.',
        reportingPeriod: 'FY 2026 rule of thumb; plan price in 2025 real terms',
        metrics: [
          { label: 'BP plan assumption — Brent', value: '$70/bbl', comparison: '2025 real terms; planning assumption' },
          { label: 'Hypothetical change', value: `${delta >= 0 ? '+' : '−'}$${absDelta.toFixed(2)}/bbl`, comparison: 'user-defined hypothetical' },
          { label: 'Published 2026 sensitivity', value: `USD ${brentPerUnit} million per USD 1/bbl` },
          { label: 'Indicative 2026 earnings effect', value: `${indicative >= 0 ? '+' : '−'}USD ${fmtNum(Math.abs(indicative), 0)} million`, comparison: absDelta > 20 ? 'indicative only — beyond reliable range' : 'approximate linear arithmetic' },
        ],
        evidence: [evFromPassage('ps-guid-sensitivities'), brentFact ? evFromFact(brentFact) : null, evFromPassage('ps-strat-prices')],
        calculation: `${delta >= 0 ? '+' : '−'}${absDelta.toFixed(2)} USD/bbl × USD ${brentPerUnit} million per USD 1/bbl = ${indicative >= 0 ? '+' : '−'}USD ${fmtNum(Math.abs(indicative), 0)} million (linear approximation, FY2026 only).`,
        limitations: SENS_LIMITATIONS,
        followUps: ['What are the limitations of the published Brent sensitivity?', 'What are BP’s plan price assumptions?'],
      });
    }
  }

  if (/plan price|price assumption|brent|henry hub|nbp|refining (indicator )?margin|rim\b/.test(q) || !hypothetical) {
    if (!/plan price|price assumption|brent|henry hub|nbp|price/.test(q)) return null;
    const ids: Array<[string, string]> = [
      ['plan_price_brent', 'Brent'],
      ['plan_price_henry_hub', 'Henry Hub'],
      ['plan_price_nbp', 'UK NBP'],
      ['plan_price_rim', 'Refining indicator margin'],
    ];
    const used: FactRecord[] = [];
    const metrics: AssistantMetric[] = [];
    for (const [mid, label] of ids) {
      const f = findFact(facts, mid, '2025 real terms');
      if (f && typeof f.value === 'number') {
        used.push(f);
        metrics.push({ label: `BP plan assumption — ${label}`, value: `$${f.value} ${f.unit.replace('USD/', '')}`, comparison: '2025 real terms; planning assumption' });
      }
    }
    if (used.length === 0) return null;
    const liveAvailable = MARKET_INDICATORS.some((m) => m.value !== null);
    return finalize(q, {
      answerType: 'guidance',
      answer:
        'BP’s published plan price assumptions, in 2025 real terms, are: Brent $70/bbl, Henry Hub $2.8/mmBtu, UK NBP $14/mmBtu and a refining indicator margin of $15/bbl. ' +
        'These are BP planning assumptions used in its strategy and guidance. They are not market prices, not spot observations and not EDI forecasts. ' +
        (liveAvailable ? '' : 'No licensed live market price feed is connected to this offline snapshot, so current spot prices are unavailable and are not fabricated. ') +
        'For context, BP also states that over 2027–2030 at $50/bbl Brent and excluding divestment proceeds its portfolio can generate cash flows covering financing costs, sustaining capital expenditure and the progressive dividend.',
      reportingPeriod: 'Strategy update 15 December 2026; 2025 real terms',
      metrics,
      evidence: [evFromPassage('ps-strat-prices'), ...used.map(evFromFact)],
      limitations: ['Plan prices are planning assumptions, not market data. EDI holds no live market feed and does not display spot prices.', 'The $50/bbl resilience statement is a BP forward-looking statement, not a result.', SNAPSHOT_NOTE],
      followUps: ['What are the limitations of the published Brent sensitivity?', 'What if Brent falls to $60 in 2026?'],
      actions: [{ label: 'Open Strategy Intelligence', route: '/strategy' }],
    });
  }
  return null;
}

// ---------------------------------------------------------------------------
// Model handlers (demonstration data)
// ---------------------------------------------------------------------------

function MODEL_LIMITATIONS(extra: string[] = []): string[] {
  return [
    'Model output from synthetic demonstration data and stated assumptions. Not BP data, not BP assets, not a forecast.',
    'Omitted from the model: tax, financing, subsidies, grants, working capital, inflation on revenue and decommissioning. Not formal investment advice.',
    ...extra,
  ];
}

function handleHighestNpv(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/(highest|top|largest|best|most valuable)/.test(q) || !/npv|net present value/.test(q)) return null;
  if (/scenario/.test(q) && !/project/.test(q)) return null;
  const committed = ctx.projects
    .filter(isCommitted)
    .map((p) => ({ p, r: projectBaseResultCached(p) }))
    .sort((a, b) => b.r.npv - a.r.npv);
  if (committed.length === 0) return null;
  const top = committed.slice(0, 5);
  const proposals = ctx.projects.length - committed.length;
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `Among the ${committed.length} committed or operating demonstration projects, the highest modeled base-case NPVs are: ${top.map((x, i) => `${i + 1}. ${x.p.name} — ${fmtUsdM(x.r.npv)}`).join('; ')}. ` +
      `All figures are model estimates from each project’s base assumptions using the EDI financial engine. ${proposals} proposals are excluded because they are not committed. ` +
      'NPV is a modeled result on synthetic demonstration data, not a BP portfolio fact.',
    reportingPeriod: 'Base assumptions, whole modeled horizon',
    metrics: top.map((x) => ({ label: x.p.name, value: fmtUsdM(x.r.npv), comparison: `${x.p.region} · ${x.p.assetType} · ${Math.round(x.p.discountRate * 1000) / 10}% discount rate · payback ${x.r.paybackYear ?? 'not reached'}` })),
    calculation: 'NPV = −capital requirement + Σ [(revenue − opex − carbon cost)_t ÷ (1 + r)^t] for t = 1..N, with r the project discount rate and N the analysis period. Source of every input: project base assumptions in the demonstration registry.',
    limitations: MODEL_LIMITATIONS(['Ranking is sensitive to each project’s discount rate and assumptions; it is not a like-for-like risk-adjusted comparison.']),
    actions: [{ label: 'Open portfolio', route: '/portfolio' }],
    followUps: ['Which projects are most sensitive to energy prices?', 'What happens if capital costs rise by 15% for Northstar?'],
  });
}

function handleLowestEmissionsScenario(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/(lowest|least|smallest|minimum|fewest)/.test(q) || !/emission/.test(q)) return null;
  if (/bp|operational scope|2019/.test(q) && !/scenario/.test(q)) return null;
  const rows = ctx.scenarios
    .map((s) => ({ s, r: resultForScenario(s, ctx.projects), p: ctx.projects.find((x) => x.id === s.projectId) }))
    .sort((a, b) => a.r.lifetimeEmissions - b.r.lifetimeEmissions);
  if (rows.length === 0) return null;
  const min = rows[0].r.lifetimeEmissions;
  const tied = rows.filter((x) => x.r.lifetimeEmissions <= min * 1.02 + 1);
  const names = tied.map((x) => `${x.p?.name ?? x.s.projectId} — ${x.s.name}`);
  const outputs = tied.map((x) => x.r.lifetimeOutput);
  const scaleDiffers = Math.max(...outputs) > Math.min(...outputs) * 1.1;
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `The lowest modeled lifetime operational emissions among the ${rows.length} demonstration scenarios is ${fmtEmissions(min)}, in ${tied.length} scenario${tied.length > 1 ? 's' : ''}: ${names.join('; ')}. ` +
      (tied.length > 1 && scaleDiffers
        ? 'These scenarios tie on modeled lifetime emissions only because they share the same emissions intensity and differ in operating years or output scale — a scenario with a construction delay operates for fewer years, and a smaller asset emits less in total without being cleaner per unit of output. Compare emissions intensity alongside the absolute total. '
        : '') +
      'Lower lifetime emissions can reflect smaller scale or fewer operating years as well as cleaner technology. Lifetime emissions are the sum of annual (output × emissions intensity) over operating years and exclude construction and value-chain emissions.',
    reportingPeriod: 'Whole modeled horizon, base and alternative scenarios',
    metrics: tied.slice(0, 6).map((x) => ({
      label: `${x.p?.name ?? x.s.projectId} · ${x.s.name}`,
      value: fmtEmissions(x.r.lifetimeEmissions),
      comparison: `intensity ${x.r.lifetimeEmissionsIntensity !== null ? x.r.lifetimeEmissionsIntensity.toFixed(4) : '—'} tCO2e/MWh · lifetime output ${fmtMWh(x.r.lifetimeOutput)} · NPV ${fmtUsdM(x.r.npv)}`,
    })),
    calculation: 'Lifetime emissions = Σ over operating years of (volume × emissions intensity). Emissions intensity is illustrative and operational only.',
    limitations: MODEL_LIMITATIONS(['Emissions estimates exclude construction, fuel combustion and value-chain emissions. A scenario with fewer operating years can show lower lifetime emissions for the same asset.']),
    actions: [{ label: 'Compare scenarios', route: `/scenario-lab/compare?ids=${tied.slice(0, 4).map((x) => x.s.id).join(',')}` }],
    followUps: ['Compare Base Case and High Demand for Northstar', 'Which projects have the highest modeled NPV?'],
  });
}

function findMentionedProject(q: string, projects: Project[]): Project | null {
  const lower = q.toLowerCase();
  for (const p of projects) if (lower.includes(p.name.toLowerCase())) return p;
  for (const p of projects) {
    const core = p.name.toLowerCase().replace(/\b(offshore|onshore)\b/g, '').replace(/\s+/g, ' ').trim();
    if (core.length >= 5 && lower.includes(core)) return p;
  }
  for (const p of projects) {
    const first = p.name.toLowerCase().split(/\s+/)[0];
    if (first.length >= 5 && new RegExp(`\\b${first.replace(/[^a-z0-9]/g, '')}\\b`).test(lower)) return p;
  }
  return null;
}

function handleCapexShock(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/capital cost|capital costs|capex|construction cost/.test(q)) return null;
  if (!/(rise|rises|increase|increases|higher|overrun|up by|hike|shock|what happens|what if)/.test(q)) return null;
  const pctMatch = q.match(/(\d+(?:\.\d+)?)\s*%/);
  const pct = pctMatch ? parseFloat(pctMatch[1]) / 100 : 0.15;
  if (!Number.isFinite(pct) || pct <= 0 || pct > 3) return null;
  const project = findMentionedProject(q, ctx.projects) ?? ctx.projects[0];
  const scenario = ctx.scenarios.find((s) => s.projectId === project.id && s.templateKey === 'base') ?? ctx.scenarios.find((s) => s.projectId === project.id);
  if (!scenario) return null;
  const opts = { levelizedCostEligible: isLevelizedCostEligible(project.assetType) };
  const base = runScenario(scenario.id, scenario.assumptions, opts);
  const shocked = runScenario(`${scenario.id}-shock`, { ...scenario.assumptions, capexAdjustment: scenario.assumptions.capexAdjustment + pct }, opts);
  const dNpv = shocked.npv - base.npv;
  const dPct = base.npv !== 0 ? dNpv / Math.abs(base.npv) : null;
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `If capital costs rise by ${fmtPct(pct, 0)} for ${project.name} (on the ${scenario.name} assumptions), modeled NPV falls from ${fmtUsdM(base.npv)} to ${fmtUsdM(shocked.npv)}, a change of ${fmtUsdM(dNpv, { sign: true })}${dPct !== null ? ` (${fmtSignedPct(dPct)})` : ''}. ` +
      `Capital requirement rises from ${fmtUsdM(base.capitalRequirement)} to ${fmtUsdM(shocked.capitalRequirement)}. Annual payback moves from ${base.paybackYear !== null ? base.paybackYear : 'not reached within the horizon'} to ${shocked.paybackYear !== null ? shocked.paybackYear : 'not reached within the horizon'}. ` +
      'This is a one-at-a-time shock: all other assumptions are unchanged.',
    reportingPeriod: `Base year ${scenario.assumptions.startYear}; ${scenario.assumptions.analysisYears}-year horizon`,
    metrics: [
      { label: 'Modeled NPV · base', value: fmtUsdM(base.npv) },
      { label: `Modeled NPV · capex +${fmtPct(pct, 0)}`, value: fmtUsdM(shocked.npv), comparison: `${fmtUsdM(dNpv, { sign: true })} (${dPct !== null ? fmtSignedPct(dPct) : 'n/a'})` },
      { label: 'Capital requirement · base', value: fmtUsdM(base.capitalRequirement) },
      { label: `Capital requirement · capex +${fmtPct(pct, 0)}`, value: fmtUsdM(shocked.capitalRequirement) },
      { label: 'Payback year', value: `${base.paybackYear ?? 'Not reached'} → ${shocked.paybackYear ?? 'Not reached'}`, comparison: 'cumulative undiscounted cash flow' },
    ],
    calculation: `Capital requirement = initial capex ${moneyM(scenario.assumptions.initialCapex)} × (1 + capex adjustment). Adjustment moves from ${fmtPct(scenario.assumptions.capexAdjustment, 1)} to ${fmtPct(scenario.assumptions.capexAdjustment + pct, 1)}. NPV is then recomputed through the full cash-flow model.`,
    limitations: MODEL_LIMITATIONS(['Holds every other input constant; real overruns often coincide with delays (see the Capital Cost Pressure scenario).']),
    actions: [
      { label: `Open ${project.name} scenarios`, route: `/portfolio/${project.id}` },
      { label: 'Open Scenario Lab', route: `/scenario-lab/${scenario.id}` },
    ],
    followUps: ['Compare Base Case and High Demand for Northstar', 'Which projects are most sensitive to energy prices?'],
  });
}

function handleCompareBaseHigh(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/compare/.test(q)) return null;
  if (!/(base case|base)\b/.test(q) || !/high demand|high-demand/.test(q)) return null;
  const project = findMentionedProject(q, ctx.projects) ?? ctx.projects[0];
  const baseS = ctx.scenarios.find((s) => s.projectId === project.id && s.templateKey === 'base');
  const highS = ctx.scenarios.find((s) => s.projectId === project.id && s.templateKey === 'high-demand');
  if (!baseS || !highS) {
    return limitation(q, `No High Demand scenario is loaded for ${project.name} in the demonstration workspace, so the comparison cannot be produced.`, {
      answerType: 'modeled',
      followUps: ['Compare Base Case and High Demand for Northstar'],
    });
  }
  const rb = resultForScenario(baseS, ctx.projects);
  const rh = resultForScenario(highS, ctx.projects);
  const dNpv = rh.npv - rb.npv;
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `For ${project.name}, High Demand produces a modeled NPV of ${fmtUsdM(rh.npv)} versus ${fmtUsdM(rb.npv)} in the Base Case (${fmtUsdM(dNpv, { sign: true })}, ${rb.npv !== 0 ? fmtSignedPct(dNpv / Math.abs(rb.npv)) : 'n/a'}). ` +
      `High Demand assumes the same capital requirement (${fmtUsdM(rh.capitalRequirement)}) but stronger energy prices, higher demand growth and a small capex adjustment relative to base. Lifetime modeled emissions are ${fmtEmissions(rh.lifetimeEmissions)} versus ${fmtEmissions(rb.lifetimeEmissions)}, because higher output raises operational emissions. ` +
      `Payback: ${rb.paybackYear ?? 'not reached'} in the Base Case versus ${rh.paybackYear ?? 'not reached'} in High Demand.`,
    reportingPeriod: `Base year ${baseS.assumptions.startYear}; ${baseS.assumptions.analysisYears}-year horizon`,
    metrics: [
      { label: 'Modeled NPV', value: `${fmtUsdM(rb.npv)} → ${fmtUsdM(rh.npv)}`, comparison: fmtUsdM(dNpv, { sign: true }) },
      { label: 'Payback year', value: `${rb.paybackYear ?? 'Not reached'} → ${rh.paybackYear ?? 'Not reached'}` },
      { label: 'Energy price', value: `$${baseS.assumptions.energyPrice}/MWh → $${highS.assumptions.energyPrice}/MWh` },
      { label: 'Demand growth', value: `${fmtPct(baseS.assumptions.demandGrowth, 1)} → ${fmtPct(highS.assumptions.demandGrowth, 1)}` },
      { label: 'Lifetime output', value: `${fmtMWh(rb.lifetimeOutput)} → ${fmtMWh(rh.lifetimeOutput)}` },
      { label: 'Lifetime operational emissions', value: `${fmtEmissions(rb.lifetimeEmissions)} → ${fmtEmissions(rh.lifetimeEmissions)}` },
      { label: 'Capital requirement', value: `${fmtUsdM(rb.capitalRequirement)} → ${fmtUsdM(rh.capitalRequirement)}` },
    ],
    calculation: 'Both scenarios are run through the same deterministic engine from their stored assumptions. Differences in NPV come from the price, growth, degradation, inflation and capex-adjustment inputs that differ between the scenarios.',
    limitations: MODEL_LIMITATIONS(['High Demand is a scenario, not a forecast; higher prices are not more probable than lower ones in this platform.']),
    actions: [{ label: 'Open side-by-side comparison', route: `/scenario-lab/compare?ids=${baseS.id},${highS.id}` }],
    followUps: ['What happens if capital costs rise by 15% for Northstar?', 'What assumptions drive this recommendation?'],
  });
}

function handleRecommendationDriver(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/(recommendation|recommended|recommend|reversal|reverse the ranking|change the ranking|drive|drives|driving)/.test(q)) return null;
  if (/scenario|project/.test(q) && !/recommend/.test(q)) return null;
  const dm = q.match(/\bd0?([1-9])\b/);
  let decision: Decision | undefined = dm ? ctx.decisions.find((d) => d.id === `d0${dm[1]}`) : undefined;
  if (!decision) decision = ctx.decisions.find((d) => d.status === 'In review');
  if (!decision) decision = priorityDecisions(ctx.decisions, ctx.scenarios, ctx.projects)[0]?.decision;
  if (!decision) return null;
  const items = decision.scenarioIds
    .map((sid) => ctx.scenarios.find((s) => s.id === sid))
    .filter((s): s is Scenario => Boolean(s))
    .map((s) => ({ scenarioId: s.id, name: s.name, result: resultForScenario(s, ctx.projects) }));
  if (items.length === 0) return null;
  const rec = buildRecommendation(items, decision.priorityWeights, decision.priorityMode, '2026-12-28T12:00:00.000Z', 'No scenarios linked.');
  const preferredScenario = ctx.scenarios.find((s) => s.id === rec.snapshot.preferredScenarioId);
  const a = preferredScenario?.assumptions;
  const w = decision.priorityWeights;
  const assumptionBits = a
    ? `discount rate ${fmtPct(a.discountRate, 1)}; initial capex ${moneyM(a.initialCapex)} with capex adjustment ${fmtPct(a.capexAdjustment, 1)}; construction delay ${a.constructionDelay} year${a.constructionDelay === 1 ? '' : 's'}; starting output ${a.annualOutput.toLocaleString('en-US')} ${a.volumeUnit}; demand growth ${fmtPct(a.demandGrowth, 1)}; degradation ${fmtPct(a.outputDegradation, 1)}; energy price $${a.energyPrice}/${a.volumeUnit}; annual opex ${moneyM(a.annualOpex)} inflating ${fmtPct(a.opexInflation, 1)}; carbon price $${a.carbonPrice}/tCO2e; emissions intensity ${a.emissionsIntensity} tCO2e/${a.volumeUnit}.`
    : '';
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `For ${decision.id.toUpperCase()} — “${decision.title}” — the recommendation prefers ${preferredScenario ? `“${preferredScenario.name}”` : 'no scenario'} under the ${decision.priorityMode.replace('-', ' ')} weighting (financial ${w.financial}, emissions ${w.emissions}, capital efficiency ${w.capitalEfficiency}). ${rec.reason} ` +
      (assumptionBits ? `The key assumptions behind the preferred scenario are: ${assumptionBits} ` : '') +
      `What could reverse the ranking: ${rec.conditions.slice(0, 4).join(' ')}`,
    reportingPeriod: `${items.length} linked scenarios; weights as stored on ${decision.id.toUpperCase()}`,
    metrics: rec.supportingMetrics.map((m) => ({ label: m.label, value: m.value })).slice(0, 6),
    calculation: 'Each of financial (NPV), emissions (lower is better) and capital efficiency (NPV ÷ capital requirement) is min-max normalised across the compared scenarios to 0–100 (0.5 when all scenarios have equal values) and combined with the stored weights. Ranking crossings are found by scanning the financial weight while reallocating the remainder proportionally.',
    limitations: MODEL_LIMITATIONS([
      'The priority weights are a decision-specific prototype setting, not a BP objective or policy.',
      'A recommendation is a model output under stated assumptions, not an approval or a financial commitment.',
      ...rec.conditions.slice(4),
    ]),
    actions: [{ label: `Open decision ${decision.id.toUpperCase()}`, route: `/decisions/${decision.id}` }],
    followUps: ['Compare Base Case and High Demand for Northstar', 'Which projects are most sensitive to energy prices?'],
  });
}

function handlePriceSensitiveProjects(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/(sensitive|sensitivity|exposed|exposure)/.test(q)) return null;
  if (!/(project|portfolio|asset|price)/.test(q)) return null;
  if (/brent|rule of thumb|published/.test(q) && !/project|portfolio/.test(q)) return null;
  const rows = ctx.projects
    .filter(isCommitted)
    .map((p) => {
      const a = baseAssumptionsForProject(p);
      const sens = computeSensitivity(p.id, a, { levelizedCostEligible: isLevelizedCostEligible(p.assetType) });
      const energy = sens.find((s) => s.inputKey === 'energyPrice');
      const base = projectBaseResultCached(p);
      return { p, energy, base };
    })
    .filter((x) => x.energy)
    .sort((a, b) => Math.abs(b.energy!.swing) - Math.abs(a.energy!.swing));
  if (rows.length === 0) return null;
  const top = rows.slice(0, 5);
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `Ranked by the absolute modeled NPV swing for a ±20% change in energy price, the most price-sensitive committed demonstration projects are: ${top
        .map((x, i) => `${i + 1}. ${x.p.name} — ${fmtUsdM(x.energy!.swing)} swing (NPV ${fmtUsdM(x.energy!.npvAtMinus20)} at −20% to ${fmtUsdM(x.energy!.npvAtPlus20)} at +20%)`)
        .join('; ')}. ` +
      'Sensitivity is one input at a time with all other assumptions held constant. Projects with a larger revenue base or higher operating leverage show wider swings.',
    reportingPeriod: 'Project base assumptions; ±20% one-at-a-time sensitivity',
    metrics: top.map((x) => ({
      label: x.p.name,
      value: fmtUsdM(x.energy!.swing),
      comparison: `NPV −20%: ${fmtUsdM(x.energy!.npvAtMinus20)} · base: ${fmtUsdM(x.base.npv)} · +20%: ${fmtUsdM(x.energy!.npvAtPlus20)} · ${x.p.assetType}`,
    })),
    calculation: 'Swing = max NPV − min NPV across energy price at −20%, −10%, base, +10% and +20%. A relative price change is applied to each project’s base energy price.',
    limitations: MODEL_LIMITATIONS(['One-at-a-time sensitivity ignores correlations (for example price and volume moving together).']),
    actions: [{ label: 'Open portfolio', route: '/portfolio' }],
    followUps: ['Which projects have the highest modeled NPV?', 'What happens if capital costs rise by 15% for Northstar?'],
  });
}

function handlePortfolioSummary(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/portfolio/.test(q)) return null;
  if (!/(npv|value|worth|capital|overview|summary|total|emission|output)/.test(q)) return null;
  const s = summarizePortfolio(ctx.projects, ctx.decisions);
  const baseline = s.baseline;
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `The demonstration portfolio has ${s.projectCount} committed or operating projects and ${s.pipelineCount} proposals. Committed projects carry ${fmtUsdM(s.capitalCommitted)} of capital, ${fmtUsdM(s.totalNpv)} of modeled base-case NPV, ${fmtMWh(s.annualOutputMWh)} of modeled annual output and ${fmtEmissions(s.annualEmissions)} of estimated annual operational emissions. ` +
      `${s.decisionsInReview.length} decision${s.decisionsInReview.length === 1 ? '' : 's'} are in review. Against the seed baseline, modeled NPV is ${fmtUsdM(s.totalNpv - baseline.totalNpv, { sign: true })}.`,
    reportingPeriod: 'Current workspace; base assumptions for commitments',
    metrics: [
      { label: 'Modeled NPV', value: fmtUsdM(s.totalNpv), comparison: `vs seed baseline ${fmtUsdM(s.totalNpv - baseline.totalNpv, { sign: true })}` },
      { label: 'Capital committed', value: fmtUsdM(s.capitalCommitted), comparison: `${s.projectCount} committed of ${ctx.projects.length} projects` },
      { label: 'Forecast annual output', value: fmtMWh(s.annualOutputMWh) },
      { label: 'Annual operational emissions', value: fmtEmissions(s.annualEmissions) },
      { label: 'Decisions in review', value: String(s.decisionsInReview.length) },
    ],
    limitations: MODEL_LIMITATIONS(['The portfolio is synthetic. Commitments exclude proposals.']),
    actions: [{ label: 'Open portfolio', route: '/portfolio' }, { label: 'Open Command Center', route: '/' }],
    followUps: ['Which projects have the highest modeled NPV?', 'Which projects are most sensitive to energy prices?'],
  });
}

function handleBpLab(q: string, ctx: AssistantContext): AssistantResponse | null {
  if (!/discretionary|decision lab|bp lab|1bn|1 bn|\$1 billion|option [abc]\b|hypothetical budget/.test(q)) return null;
  const e = evaluateBpLab(ctx.bpLab);
  const parts = e.rows.map((r) => `${r.option.shortName}: modeled NPV ${fmtUsdM(r.result.npv)}, capital ${fmtUsdM(r.result.capitalRequirement)}, payback ${r.result.paybackYear ?? 'not reached'}`);
  const allCapital = e.rows.reduce((s, r) => s + r.result.capitalRequirement, 0);
  const allNpv = e.rows.reduce((s, r) => s + r.result.npv, 0);
  return finalize(q, {
    answerType: 'modeled',
    answer:
      `Under the hypothetical USD 1.0 billion discretionary budget, the three illustrative options model as follows: ${parts.join('; ')}. ` +
      `All three together require ${fmtUsdM(allCapital)} in the seeded configuration (combined modeled NPV ${fmtUsdM(allNpv)}) — ${allCapital > e.budget ? 'more than the budget' : 'within the budget'} — so the budget-constrained optimizer selects ${e.bestComboNames.join(' + ')} (capital ${fmtUsdM(e.bestCombo.capital)}, combined modeled NPV ${fmtUsdM(e.bestCombo.npv)}). ` +
      'The options are invented for this prototype and are not BP projects or BP economics.',
    reportingPeriod: 'Hypothetical 15-year options starting 2027',
    metrics: e.rows.map((r) => ({
      label: r.option.shortName,
      value: fmtUsdM(r.result.npv),
      comparison: `NPV · capital ${fmtUsdM(r.result.capitalRequirement)} · payback ${r.result.paybackYear ?? 'not reached'} · ${fmtEmissions(r.result.lifetimeEmissions)} lifetime emissions`,
    })),
    limitations: [BP_LAB_DISCLAIMER, ...MODEL_LIMITATIONS()],
    actions: [{ label: 'Open Financial Decision Lab', route: '/decision-lab' }],
    followUps: ['Which projects have the highest modeled NPV?', 'What are BP’s plan price assumptions?'],
  });
}

// ---------------------------------------------------------------------------
// Passage retrieval fallback
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'what', 'how', 'does', 'did', 'was', 'were', 'are', 'from', 'that', 'this', 'have', 'has', 'had', 'about', 'into', 'than', 'then', 'they', 'their', 'you', 'your', 'can', 'could', 'would', 'should', 'please', 'tell', 'explain', 'between', 'compared', 'compare', 'bp', 'bp\'s', 'much', 'many', 'which', 'when', 'where', 'why', 'who', 'its', 'our', 'out', 'per', 'not', 'but', 'all', 'any', 'more', 'most', 'over', 'under', 'been', 'being']);

function retrievePassage(q: string): { id: string; score: number } | null {
  const tokens = q
    .replace(/[^a-z0-9$%. ]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  if (tokens.length === 0) return null;
  let best: { id: string; score: number } | null = null;
  for (const p of PASSAGES) {
    const hay = `${p.title} ${p.section} ${p.text} ${p.tags.join(' ')}`.toLowerCase();
    const tagHay = p.tags.join(' ').toLowerCase();
    let score = 0;
    for (const t of new Set(tokens)) {
      if (tagHay.includes(t)) score += 2;
      else if (hay.includes(t)) score += 1;
    }
    const ratio = score / Math.sqrt(new Set(tokens).size);
    if (!best || score > best.score) best = { id: p.id, score: score + ratio * 0.01 };
  }
  if (!best) return null;
  const rounded = Math.floor(best.score);
  return rounded >= 3 ? { id: best.id, score: rounded } : null;
}

function answerFromPassage(q: string, passageId: string): AssistantResponse | null {
  const p = passageById(passageId);
  if (!p) return null;
  const s = sourceById(p.sourceId);
  return finalize(q, {
    answerType: 'factual',
    answer: p.text,
    reportingPeriod: p.period,
    evidence: [evFromPassage(p.id)],
    limitations: [`This answer is the curated public passage “${p.title}” from ${s?.name ?? p.sourceId}. It is the loaded text, not a live retrieval.`, SNAPSHOT_NOTE],
    followUps: ['Compare Q3 2026 operating cash flow with Q3 2025', 'What are BP’s plan price assumptions?'],
  });
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export function answerQuestion(question: string, ctx: AssistantContext): AssistantResponse {
  const raw = question.trim();
  if (!raw) {
    return limitation(question, 'Ask a question about BP’s verified public disclosures, BP’s published strategy and guidance, the demonstration portfolio, or the hypothetical BP decision lab.');
  }
  const q = normalize(raw);
  const { facts } = ctx;

  // 0. Requests for private / internal information are declined explicitly.
  if (/\b(internal|confidential|unpublished|non-public|insider|secret|private|board paper|management accounts|unreleased|leaked)\b/.test(q) && /(bp|budget|plan|forecast|model|threshold|data|document|memo|price|cost|asset|earnings|economics)/.test(q)) {
    return limitation(
      question,
      'I can only use verified public BP disclosures, the demonstration workspace and the EDI financial engine. I do not have access to BP internal, confidential or unpublished information, and I will not speculate about it. Internal investment thresholds, project-level capital expenditure and unpublished forecasts are explicitly marked as not available.',
      {
        limitations: ['Access is limited to the loaded public snapshot and synthetic demonstration data.', 'Private BP information is out of scope by design.'],
        evidence: [evFromPassage('ps-guid-sensitivities')].filter(Boolean) as AssistantEvidence[],
        followUps: ['What are BP’s published capital discipline targets?', 'What are BP’s plan price assumptions?'],
      },
    );
  }

  // 1. BP structured fact intents ---------------------------------------------------------
  let res: AssistantResponse | null = null;

  if (/tangguh/.test(q)) res = handleTangguh(q);
  if (!res && /roace|return on average capital employed/.test(q)) res = handleRoace(q, facts);
  if (!res && /(segment|reporting structure|taxonomy|upstream and downstream)/.test(q)) res = handleSegments(q, facts);
  if (!res && /(operating cash flow|\bocf\b|cash flow from operations|cash generated from operations)/.test(q)) res = handleOperatingCashFlow(q, facts);
  if (!res && /(underlying (replacement cost )?profit|underlying rc|replacement cost profit|\burc\b|earnings per share|adjusted eps|\beps\b)/.test(q) && /\b(profit|rc|earnings|eps)\b/.test(q) && !/target|growth|cagr/.test(q)) res = handleUnderlyingRcProfit(q, facts);
  if (!res && /net debt/.test(q)) res = handleNetDebt(q, facts);
  if (!res && /(sensitivity|sensitivities|rule of thumb)/.test(q) && /(brent|henry hub|nbp|rim|refining|price)/.test(q) && !/project|portfolio|scenario/.test(q)) res = handleSensitivity(q, facts);
  if (!res && /(brent|plan price|price assumption|henry hub|nbp|refining (indicator )?margin)/.test(q) && !/project|portfolio|scenario|npv/.test(q)) res = handlePlanPricesOrHypothetical(q, facts);
  if (!res && /(guidance|outlook)/.test(q) && !/strategy update/.test(q)) res = handleGuidance(q, facts);
  if (!res && /(capital expenditure|capex|capital spending|investment spend)/.test(q) && !/target|frame|guidance|rise|rises|increase|increases|higher|overrun|what if|what happens|shock|fall|falls|drop|drops/.test(q)) res = handleCapexActuals(q, facts);
  if (!res && /(operating expenditure|\bopex\b|underlying opex)/.test(q)) res = handleOpex(q, facts);
  if (!res && /(emission|methane|scope 1|scope 2|scope 3|carbon intensity|boundary)/.test(q) && !/project|portfolio|scenario|npv|lowest|asset/.test(q)) res = handleEmissionsFacts(q, facts);
  if (!res && /(reliability|availability|refinery throughput|throughput)/.test(q)) res = handleReliability(q, facts);
  if (!res && /(production|output guidance|boe\/day)/.test(q) && !/project|scenario|target|growth/.test(q)) res = handleProduction(q, facts);
  if (!res && /(capital discipline|capital allocation|capital framework|shareholder return|buyback|buy-back|dividend|sustaining capex|irr|hurdle|cost base|^what.*strategy|strategy update|bp'?s strategy|strategic priorities|priorities|pillars)/.test(q)) res = handleStrategy(q, facts);
  if (!res && /(^|\s)targets?\b/.test(q) && /(bp|2030|financial|operational|production|reliability|emissions|opex|gearing)/.test(q)) res = handleStrategy(q, facts);

  // 2. Model intents (demonstration portfolio and BP lab) ------------------------------------
  if (!res) res = handleCapexShock(q, ctx);
  if (!res) res = handleCompareBaseHigh(q, ctx);
  if (!res) res = handleRecommendationDriver(q, ctx);
  if (!res) res = handleLowestEmissionsScenario(q, ctx);
  if (!res) res = handleHighestNpv(q, ctx);
  if (!res) res = handlePriceSensitiveProjects(q, ctx);
  if (!res) res = handleBpLab(q, ctx);
  if (!res) res = handlePortfolioSummary(q, ctx);

  // 3. Public asset registry lookup (after structured facts, before generic passage retrieval)
  if (!res && /(asset|project|status|divest|sold|sale|acquired|stake|field|castrol|culzean|gelsenkirchen|bumerangue|tortue|tangguh|mad dog|atlantis|whiting|dagang|pangda|khazzan|rhum|andrew|clair|browse|capricornus|calypso|volans|kaskida|palantir|gta|greater tortue|gelsenkirchen)/.test(q)) {
    res = handlePublicAsset(q, facts);
  }

  // 4a. Market-price forecasts and speculation are out of scope; never answer them from a loosely matched passage.
  if (!res && /\b(share price|stock price|share prices|market capitali[sz]ation|market cap|price target|analyst rating|valuation of bp|dividend forecast|future (?:oil |gas |brent |carbon )?prices?)\b/.test(q)) {
    return limitation(
      question,
      `${NOT_AVAILABLE_TEXT} I cannot forecast or predict BP’s share price, market valuation or future market prices: EDI holds no live market price feed and will not guess or invent a figure or a citation.`,
      {
        followUps: ['What are BP’s plan price assumptions?', 'Compare Q3 2026 operating cash flow with Q3 2025', 'What is BP’s capital discipline framework?'],
      },
    );
  }

  // 4. Generic passage retrieval over the curated public passage index
  if (!res) {
    const hit = retrievePassage(q);
    if (hit) res = answerFromPassage(q, hit.id);
  }

  // 5. Honest limitation
  if (!res) {
    return limitation(
      question,
      `${NOT_AVAILABLE_TEXT} I cannot answer “${raw}” from the loaded records, and I will not guess or invent a figure or a citation.`,
      {
        followUps: ['Compare Q3 2026 operating cash flow with Q3 2025', 'Which BP targets relate to capital discipline?', 'Which projects have the highest modeled NPV?', 'What are BP’s plan price assumptions?'],
      },
    );
  }

  // 6. Guard: factual or guidance answers must carry supporting evidence.
  if ((res.answerType === 'factual' || res.answerType === 'guidance') && res.evidence.length === 0) {
    return limitation(question, `${NOT_AVAILABLE_TEXT} No supporting public source could be attached to this answer, so it is withheld.`, {});
  }

  return res;
}
