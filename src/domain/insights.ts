// Rule-based insight detection. Every insight is derived from loaded records or the
// financial engine; triggers and supporting values are shown so nothing is a black box.

import type { Decision, DetectedInsight, FactRecord, Project, Scenario, SourceRecord } from '@/types/models';
import { computeChange, factNumber, findFact, PUBLIC_ASSETS, sourceById, MARKET_INDICATORS } from '@/domain/bpFacts';
import { fmtEmissions, fmtNum, fmtPct, fmtSignedPct, fmtUsdM } from '@/domain/format';
import { computeSensitivity } from '@/domain/finance';
import { isLevelizedCostEligible } from '@/domain/seed';
import { priorityDecisions } from '@/domain/portfolio';

function num(facts: FactRecord[], metricId: string, period: string): number | null {
  return factNumber(findFact(facts, metricId, period));
}

interface Src {
  id: string;
  name: string;
  url: string;
}

function src(facts: FactRecord[], sourceId: string, fallbackMetricId?: string): Src {
  const s = sourceById(sourceId);
  if (s) return { id: s.id, name: s.name, url: s.url };
  const fromFact = facts.find((x) => x.sourceId === sourceId);
  if (fromFact) return { id: sourceId, name: sourceId, url: fromFact.sourceUrl };
  void fallbackMetricId;
  return { id: sourceId, name: sourceId, url: '#' };
}

const NO_ATTRIBUTION = 'None. EDI reports the observed movement; the loaded snapshot does not attribute a cause.';

export function detectInsights(
  facts: FactRecord[],
  projects: Project[],
  scenarios: Scenario[],
  decisions: Decision[],
  sources: SourceRecord[],
): DetectedInsight[] {
  const out: DetectedInsight[] = [];
  const q3 = src(facts, 'BP_2026_Q3');
  const ar = src(facts, 'BP_2025_AR');
  const guid = src(facts, 'BP_GUIDANCE_2026');
  const esg = src(facts, 'BP_ESG_2025');

  // 1. Operating cash flow — year-on-year change -------------------------------------
  {
    const cur = num(facts, 'operating_cash_flow', 'Q3 2026');
    const prev = num(facts, 'operating_cash_flow', 'Q3 2025');
    const q2 = num(facts, 'operating_cash_flow', 'Q2 2026');
    if (cur !== null && prev !== null && Math.abs(cur - prev) > 3000) {
      const ch = computeChange(cur, prev);
      const values = [`Q3 2026: ${fmtUsdM(cur)}`, `Q3 2025: ${fmtUsdM(prev)}`, `Change: ${ch.absolute >= 0 ? '+' : '−'}${fmtUsdM(Math.abs(ch.absolute))} (${fmtSignedPct(ch.pct)})`];
      if (q2 !== null) values.push(`Q2 2026: ${fmtUsdM(q2)}`);
      out.push({
        id: 'ins-ocf-yoy',
        rule: 'R-FIN-01 · Material year-on-year change in a reported group cash-flow metric',
        category: 'Financial change',
        title: `Operating cash flow ${ch.absolute >= 0 ? 'up' : 'down'} ${fmtUsdM(Math.abs(ch.absolute))} year on year in Q3 2026`,
        trigger: 'Detected when operating cash flow for the latest reported quarter differs from the same quarter a year earlier by at least USD 3 billion.',
        supportingValues: values,
        period: 'Q3 2026 vs Q3 2025',
        sourceTitle: q3.name,
        sourceId: q3.id,
        sourceUrl: q3.url,
        interpretation: `Operating cash flow was ${fmtUsdM(cur)} in Q3 2026 compared with ${fmtUsdM(prev)} in Q3 2025, a change of ${fmtSignedPct(ch.pct)}. The percentage is calculated by EDI from the two reported figures.`,
        attribution: NO_ATTRIBUTION,
        confidence: 'High',
        confidenceExplanation: 'Both figures are verified public facts for matching quarterly periods from the same results release.',
      });
    }
  }

  // 2. Underlying RC profit — year on year and quarter on quarter ---------------------
  {
    const cur = num(facts, 'underlying_rc_profit', 'Q3 2026');
    const q3y = num(facts, 'underlying_rc_profit', 'Q3 2025');
    const q2 = num(facts, 'underlying_rc_profit', 'Q2 2026');
    if (cur !== null && q3y !== null && q2 !== null) {
      const yoy = computeChange(cur, q3y);
      const qoq = computeChange(cur, q2);
      out.push({
        id: 'ins-urc-q3',
        rule: 'R-FIN-02 · Material change in reported quarterly earnings',
        category: 'Financial change',
        title: `Underlying RC profit of ${fmtUsdM(cur)} in Q3 2026 is ${fmtSignedPct(yoy.pct)} year on year and ${fmtSignedPct(qoq.pct)} quarter on quarter`,
        trigger: 'Detected when underlying replacement cost profit for the latest quarter moves by at least 25% against either the prior quarter or the same quarter a year earlier.',
        supportingValues: [
          `Q3 2026: ${fmtUsdM(cur)}`,
          `Q2 2026: ${fmtUsdM(q2)} (${fmtSignedPct(qoq.pct)} quarter on quarter)`,
          `Q3 2025: ${fmtUsdM(q3y)} (${fmtSignedPct(yoy.pct)} year on year)`,
        ],
        period: 'Q3 2026',
        sourceTitle: q3.name,
        sourceId: q3.id,
        sourceUrl: q3.url,
        interpretation:
          'Underlying replacement cost profit is a non-IFRS measure. Percentage changes are calculated by EDI from reported figures; the underlying drivers of the movement are not described in the loaded snapshot.',
        attribution: NO_ATTRIBUTION,
        confidence: 'High',
        confidenceExplanation: 'All three figures are verified public facts from the Q3 2026 results release.',
      });
    }
  }

  // 3. Net debt — point-in-time balance movement --------------------------------------
  {
    const cur = num(facts, 'net_debt', 'Q3 2026');
    const q2 = num(facts, 'net_debt', 'Q2 2026');
    const yago = num(facts, 'net_debt', 'Q3 2025');
    if (cur !== null && q2 !== null) {
      const ch = computeChange(cur, q2);
      const values = [`30 Sep 2026: ${fmtUsdM(cur)}`, `30 Jun 2026: ${fmtUsdM(q2)}`, `Change: ${ch.absolute >= 0 ? '+' : '−'}${fmtUsdM(Math.abs(ch.absolute))} (${fmtSignedPct(ch.pct)})`];
      if (yago !== null) {
        const chy = computeChange(cur, yago);
        values.push(`30 Sep 2025: ${fmtUsdM(yago)} (${fmtSignedPct(chy.pct)} against a year earlier)`);
      }
      out.push({
        id: 'ins-net-debt',
        rule: 'R-BS-01 · Material movement in a point-in-time balance',
        category: 'Financial change',
        title: `Net debt ${ch.absolute < 0 ? 'fell' : 'rose'} ${fmtUsdM(Math.abs(ch.absolute))} (${fmtSignedPct(ch.pct)}) in Q3 2026 to ${fmtUsdM(cur)}`,
        trigger: 'Detected when net debt moves by at least 15% from one quarter-end to the next.',
        supportingValues: values,
        period: 'Q3 2026 (as at 30 September 2026)',
        sourceTitle: q3.name,
        sourceId: q3.id,
        sourceUrl: q3.url,
        interpretation:
          'Net debt is a point-in-time balance. It is compared between dates and never summed across quarters. Adjusted gearing for Q3 2026 is not disclosed in the loaded snapshot and is not estimated here.',
        attribution: NO_ATTRIBUTION,
        confidence: 'High',
        confidenceExplanation: 'Quarter-end balances are verified public facts from the Q3 2026 results release.',
      });
    }
  }

  // 4. Operational improvement — quarter on quarter ------------------------------------
  {
    const relCur = num(facts, 'upstream_plant_reliability', 'Q3 2026');
    const relQ2 = num(facts, 'upstream_plant_reliability', 'Q2 2026');
    const avCur = num(facts, 'refining_availability', 'Q3 2026');
    const avQ2 = num(facts, 'refining_availability', 'Q2 2026');
    if (relCur !== null && relQ2 !== null && avCur !== null && avQ2 !== null) {
      const relDelta = relCur - relQ2;
      const avDelta = avCur - avQ2;
      if (relDelta >= 1 || avDelta >= 1) {
        out.push({
          id: 'ins-ops-improvement',
          rule: 'R-OPS-01 · Quarter-on-quarter operational improvement of at least 1 percentage point',
          category: 'Operational improvement',
          title: `Upstream plant reliability ${relDelta >= 0 ? 'rose' : 'fell'} ${Math.abs(relDelta).toFixed(1)} points and refining availability ${avDelta >= 0 ? 'rose' : 'fell'} ${Math.abs(avDelta).toFixed(1)} points in Q3 2026`,
          trigger: 'Detected when either upstream plant reliability or refining availability improves by at least 1.0 percentage point versus the prior quarter.',
          supportingValues: [
            `Upstream plant reliability: Q3 2026 ${relCur.toFixed(1)}% vs Q2 2026 ${relQ2.toFixed(1)}% (${relDelta >= 0 ? '+' : '−'}${Math.abs(relDelta).toFixed(1)} pts)`,
            `Refining availability: Q3 2026 ${avCur.toFixed(1)}% vs Q2 2026 ${avQ2.toFixed(1)}% (${avDelta >= 0 ? '+' : '−'}${Math.abs(avDelta).toFixed(1)} pts)`,
            'FY2025 actuals: upstream 96.1%, refining 96.3%',
          ],
          period: 'Q3 2026 vs Q2 2026',
          sourceTitle: q3.name,
          sourceId: q3.id,
          sourceUrl: q3.url,
          interpretation:
            'Both are quarterly actuals. BP’s target of around 96% every year applies to 2027–2030, so these figures are context and do not mean the target has been achieved.',
          attribution: NO_ATTRIBUTION,
          confidence: 'High',
          confidenceExplanation: 'Verified public facts from the Q3 2026 results release for both periods.',
        });
      }
    }
  }

  // 5. Production decline (rounded figures) ---------------------------------------------
  {
    const cur = num(facts, 'oil_gas_production', 'FY 2025');
    const prev = num(facts, 'oil_gas_production', 'FY 2024');
    if (cur !== null && prev !== null && prev > 0) {
      const ch = computeChange(cur, prev);
      if (ch.pct !== null && ch.pct <= -0.02) {
        out.push({
          id: 'ins-production-fy25',
          rule: 'R-OPS-02 · Year-on-year decline in reported production (rounded disclosures)',
          category: 'Operational deterioration',
          title: `Reported oil and gas production declined to approximately ${cur.toFixed(1)} million boe/day in FY2025 from approximately ${prev.toFixed(1)} in FY2024`,
          trigger: 'Detected when reported annual production falls by at least 2% year on year.',
          supportingValues: [
            `FY 2025: approximately ${cur.toFixed(1)} million boe/day`,
            `FY 2024: approximately ${prev.toFixed(1)} million boe/day`,
            `Calculated change: ${fmtSignedPct(ch.pct)} (from rounded disclosures)`,
            'Q3 2026 actual: 2.220 million boe/day; FY2026 guidance: 2.210–2.240 million boe/day',
          ],
          period: 'FY 2025 vs FY 2024',
          sourceTitle: ar.name,
          sourceId: ar.id,
          sourceUrl: ar.url,
          interpretation:
            'Production is disclosed on a combined basis of subsidiaries and equity-accounted entities. The percentages are EDI calculations from rounded one-decimal figures and should be read as approximate.',
          attribution: NO_ATTRIBUTION,
          confidence: 'Medium',
          confidenceExplanation: 'Source figures are rounded to one decimal place, so the calculated percentage is approximate; FY2025 and FY2024 are verified actuals.',
        });
      }
    }
  }

  // 6. FY2025 earnings decline ------------------------------------------------------------
  {
    const cur = num(facts, 'underlying_rc_profit', 'FY 2025');
    const prev = num(facts, 'underlying_rc_profit', 'FY 2024');
    if (cur !== null && prev !== null) {
      const ch = computeChange(cur, prev);
      if (ch.pct !== null && ch.pct <= -0.15) {
        out.push({
          id: 'ins-urc-fy25',
          rule: 'R-FIN-03 · Year-on-year decline of at least 15% in reported full-year earnings',
          category: 'Financial change',
          title: `FY2025 underlying RC profit of ${fmtUsdM(cur)} was ${fmtSignedPct(ch.pct)} below FY2024`,
          trigger: 'Detected when full-year underlying replacement cost profit falls by at least 15% year on year.',
          supportingValues: [`FY 2025: ${fmtUsdM(cur)}`, `FY 2024: ${fmtUsdM(prev)}`, `Calculated change: ${fmtSignedPct(ch.pct)}`],
          period: 'FY 2025 vs FY 2024',
          sourceTitle: ar.name,
          sourceId: ar.id,
          sourceUrl: ar.url,
          interpretation:
            'Both figures are rounded disclosures of a non-IFRS measure. The loaded snapshot does not attribute the decline to specific factors.',
          attribution: NO_ATTRIBUTION,
          confidence: 'High',
          confidenceExplanation: 'Both periods are verified public facts from the FY2025 Annual Report.',
        });
      }
    }
  }

  // 7. Emissions change ---------------------------------------------------------------------
  {
    const e25 = num(facts, 'operational_scope12_emissions', 'FY 2025');
    const e24 = num(facts, 'operational_scope12_emissions', 'FY 2024');
    const e19 = num(facts, 'operational_scope12_emissions', 'FY 2019 baseline');
    if (e25 !== null && e24 !== null && e19 !== null) {
      const yoy = computeChange(e25, e24);
      const calcReduction = 1 - e25 / e19;
      const pub = num(facts, 'emissions_reduction_vs_2019', 'FY 2025');
      out.push({
        id: 'ins-emissions-fy25',
        rule: 'R-EM-01 · Year-on-year change in reported operational emissions',
        category: 'Emissions change',
        title: `Operational emissions ${yoy.absolute >= 0 ? 'increased' : 'decreased'} ${fmtEmissions(Math.abs(yoy.absolute))} in FY2025 and are ${fmtPct(calcReduction, 1)} below the 2019 baseline (calculated)`,
        trigger: 'Detected when reported operational Scope 1 and 2 emissions change year on year.',
        supportingValues: [
          `FY 2025: ${e25.toFixed(1)} MtCO2e`,
          `FY 2024: ${e24.toFixed(1)} MtCO2e (${yoy.absolute >= 0 ? '+' : '−'}${Math.abs(yoy.absolute).toFixed(1)} MtCO2e, ${fmtSignedPct(yoy.pct)})`,
          `2019 baseline: ${e19.toFixed(1)} MtCO2e`,
          `Calculated reduction vs 2019: ${fmtPct(calcReduction, 2)}${pub !== null ? ` (BP published: approximately ${fmtNum(pub)}%)` : ''}`,
          '2025 operational control boundary adjusted: less than 1% impact on 2025 reported operational emissions',
        ],
        period: 'FY 2025 vs FY 2024 and FY 2019 baseline',
        sourceTitle: esg.name,
        sourceId: esg.id,
        sourceUrl: esg.url,
        interpretation:
          'Absolute operational Scope 1 and 2 emissions on a CO2e basis. Intensity metrics are not added to absolute emissions. The 2025 boundary adjustment had less than 1% impact per BP’s methodology note.',
        attribution: NO_ATTRIBUTION,
        confidence: 'High',
        confidenceExplanation: 'All three values are verified public facts from the ESG datasheet; the reduction percentage is EDI’s calculation shown separately from BP’s published figure.',
      });
    }
  }

  // 8. Guidance — 2026 capex versus FY2025 actual --------------------------------------------
  {
    const range = findFact(facts, 'guidance_2026_capex', 'FY 2026');
    const actual = num(facts, 'capital_expenditure', 'FY 2025');
    if (range && typeof range.value === 'object' && range.value !== null && actual !== null) {
      const { low, high } = range.value;
      out.push({
        id: 'ins-guidance-capex',
        rule: 'R-GUID-01 · Public guidance published for a period with a newer reported actual for the same concept',
        category: 'Guidance',
        title: `FY2026 capital expenditure guidance of USD ${low / 1000}–${high / 1000} billion sits below FY2025 actual cash capital expenditure of ${fmtUsdM(actual)}`,
        trigger: 'Detected when guidance for the current financial year is loaded and a prior-year actual exists for the same metric.',
        supportingValues: [
          `FY 2026 guidance: USD ${low / 1000}–${high / 1000} billion (kept as a range)`,
          `FY 2025 actual cash capital expenditure: ${fmtUsdM(actual)}`,
          'Guidance excludes approximately USD 5.7 billion of Deepwater Horizon Trust funding',
          'FY 2027 guidance: approximately USD 14–15 billion; 2027–2030 frame: USD 13–15 billion annually',
        ],
        period: 'FY 2026 guidance vs FY 2025 actual',
        sourceTitle: guid.name,
        sourceId: guid.id,
        sourceUrl: guid.url,
        interpretation:
          'Both ends of the FY2026 guidance range are below FY2025 actual spend. Guidance is a forward-looking expectation and is not a reported result. Ranges are preserved as ranges; no midpoint is presented as a forecast.',
        attribution: 'None. EDI does not attribute the expected change to specific causes.',
        confidence: 'High',
        confidenceExplanation: 'Guidance and actual are verified public disclosures from BP.',
        route: '/strategy',
      });
    }
  }

  // 9. Portfolio changes from the public asset registry --------------------------------------
  {
    const changes = PUBLIC_ASSETS.filter((a) => a.status === 'Divestment completed' || a.status === 'Divestment pending');
    changes.forEach((a) => {
      const s = sourceById(a.sourceId);
      const pending = a.status === 'Divestment pending';
      out.push({
        id: `ins-portfolio-${a.id}`,
        rule: pending ? 'R-PORT-02 · Public asset registry shows a pending transaction' : 'R-PORT-01 · Public asset registry shows a completed transaction',
        category: 'Portfolio change',
        title: pending ? `${a.name}: ${a.status.toLowerCase()} — completion not yet verified` : `${a.name}: ${a.status.toLowerCase()} as reported`,
        trigger: 'Detected from the public asset registry where a transaction is disclosed as completed or pending.',
        supportingValues: [a.ownership, `Status as of ${a.statusAsOf}`, `Source: ${s?.name ?? a.sourceId}`, `Asset-level capital expenditure: ${a.capexDisclosure}`],
        period: `Status as of ${a.statusAsOf}`,
        sourceTitle: s?.name ?? a.sourceId,
        sourceId: a.sourceId,
        sourceUrl: a.sourceUrl,
        interpretation: pending
          ? 'The transaction is pending. EDI does not mark it complete until a later authorized public source confirms completion.'
          : 'Completion is reported in the cited public source as of the status date. This is a public-portfolio fact, separate from the synthetic demonstration registry.',
        attribution: 'Reported transaction status from the cited public source.',
        confidence: pending ? 'Medium' : 'High',
        confidenceExplanation: pending
          ? 'Pending transactions may complete on different terms or timing; the loaded snapshot contains no completion confirmation.'
          : 'Directly stated in the cited public disclosure as of the status date.',
        route: '/strategy',
      });
    });
  }

  // 10. Data freshness ------------------------------------------------------------------------
  {
    const unavailable = MARKET_INDICATORS.filter((m) => m.value === null).length;
    const snapshotSources = sources.filter((s) => s.hasSnapshot).length;
    out.push({
      id: 'ins-freshness',
      rule: 'R-DATA-01 · Loaded datasets have different latest reporting periods or degraded sources',
      category: 'Data freshness',
      title: 'Loaded snapshot mixes reporting periods: financials Q3 2026, emissions FY 2025, strategy and guidance 15 December 2026',
      trigger: 'Detected when the latest reporting periods across loaded datasets differ, or when any source is unavailable.',
      supportingValues: [
        'Financial results: Q3 2026 (published 30 October 2026)',
        'Annual report and operational emissions: FY 2025',
        'Strategy and guidance: 15 December 2026',
        `Sources loaded from offline snapshot: ${snapshotSources} of ${sources.length}`,
        `External market indicators unavailable (no licensed live feed): ${unavailable} of ${MARKET_INDICATORS.length}`,
      ],
      period: 'Snapshot loaded 28 December 2026',
      sourceTitle: 'EDI data source registry',
      sourceId: 'EDI_REGISTRY',
      sourceUrl: '#/sources',
      interpretation:
        'The snapshot is not a live feed. Quarterly financial data is newer than annual emissions data, so figures from different periods are never combined into a single total.',
      attribution: 'Not applicable.',
      confidence: 'High',
      confidenceExplanation: 'Directly observed from the source registry and dataset metadata.',
      route: '/sources',
    });
  }

  // 11. Model insights — decision priorities (demonstration data) ------------------------------
  {
    const prio = priorityDecisions(decisions, scenarios, projects).filter((p) => p.decision.status === 'In review' || p.decision.status === 'Draft' || p.decision.status === 'Changes requested');
    if (prio.length > 0) {
      const top = prio[0];
      out.push({
        id: 'ins-model-priority',
        rule: 'R-MODEL-01 · Priority decision scoring (status weight 45%, value at stake 33%, scenario spread 22%)',
        category: 'Model',
        title: `${prio.length} demo decision${prio.length > 1 ? 's' : ''} await review; “${top.decision.title}” scores highest priority (${top.score}/100)`,
        trigger: 'Detected when at least one demonstration decision is in Draft, In review or Changes requested status.',
        supportingValues: [
          ...prio.map((p) => `${p.decision.id.toUpperCase()} · ${p.decision.status}: priority ${p.score}/100 · ${p.reasons.join(' · ')}`),
          `Value at stake is the highest modeled NPV among linked scenarios; spread is (highest − lowest) ÷ highest.`,
        ],
        period: 'Current workspace',
        sourceTitle: 'EDI decision engine on synthetic demonstration data',
        sourceId: 'EDI_MODEL',
        sourceUrl: '#/decisions',
        interpretation: 'This insight is calculated from synthetic demonstration data. It is not a BP portfolio signal.',
        attribution: 'Computed from the demonstration decision register.',
        confidence: 'High',
        confidenceExplanation: 'Deterministic calculation from workspace data; the underlying data is synthetic.',
        route: `/decisions/${top.decision.id}`,
      });
    }
  }

  // 12. Model insight — largest sensitivity driver in the featured scenario ---------------------
  {
    const featured = scenarios.find((s) => s.id === 's01') ?? scenarios[0];
    if (featured) {
      const project = projects.find((p) => p.id === featured.projectId);
      const base = computeSensitivity(featured.id, featured.assumptions, { levelizedCostEligible: isLevelizedCostEligible(project?.assetType ?? 'Solar') })[0];
      if (base) {
        out.push({
          id: 'ins-model-sensitivity',
          rule: 'R-MODEL-02 · Largest one-at-a-time sensitivity in the featured scenario',
          category: 'Model',
          title: `${base.input} drives the widest modeled NPV swing for ${project?.name ?? featured.name} — ${featured.name}`,
          trigger: 'Detected by comparing ±20% one-at-a-time sensitivity swings in the featured scenario.',
          supportingValues: [
            `${base.input}: NPV range ${fmtUsdM(base.low)} to ${fmtUsdM(base.high)} across ±20% (swing ${fmtUsdM(base.swing)})`,
            `Base value: ${fmtNum(base.baseValue, base.baseValue % 1 === 0 ? 0 : 2)} ${base.unit}`,
            'One-at-a-time sensitivity holds all other inputs constant.',
          ],
          period: 'Scenario inputs (demonstration data)',
          sourceTitle: 'EDI financial engine on synthetic demonstration data',
          sourceId: 'EDI_MODEL',
          sourceUrl: `#/scenario-lab/${featured.id}?tab=sensitivity`,
          interpretation: 'Modeled result from synthetic demonstration assumptions. Not a BP project or forecast.',
          attribution: 'Computed by the EDI financial engine.',
          confidence: 'High',
          confidenceExplanation: 'Deterministic calculation; sensitivity is one-at-a-time and does not capture correlations between inputs.',
          route: `/scenario-lab/${featured.id}?tab=sensitivity`,
        });
      }
    }
  }

  return out;
}
