// Real CSV / JSON export builders. The same projection functions feed both the UI tables
// and exported files so exported rows always match what is shown on screen.

import type {
  ActivityEntry,
  BpLabOption,
  Decision,
  FactRecord,
  Project,
  Scenario,
  ScenarioResult,
  SourceRecord,
} from '@/types/models';
import { isCommitted, projectBaseResultCached } from '@/domain/portfolio';
import { isLevelizedCostEligible, resultForScenario } from '@/domain/seed';
import { fmtVolume } from '@/domain/format';

export function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) lines.push(row.map(csvEscape).join(','));
  return lines.join('\r\n') + '\r\n';
}

export function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Portfolio
// ---------------------------------------------------------------------------

export const PORTFOLIO_CSV_HEADERS = [
  'projectId',
  'name',
  'region',
  'country',
  'assetType',
  'status',
  'committed',
  'capitalCostUsdM',
  'annualOpexUsdM',
  'annualOutputMWh',
  'energyPriceUsdPerMWh',
  'emissionsFactorTCO2ePerMWh',
  'annualEmissionsTCO2e',
  'npvUsdM',
  'paybackYear',
  'levelizedCostUsdPerMWh',
  'lifetimeEmissionsTCO2e',
  'discountRate',
  'dataClass',
] as const;

export function portfolioCsvRows(projects: Project[], results?: Record<string, ScenarioResult>): Array<Array<string | number | null | undefined>> {
  return projects.map((p) => {
    const r = results?.[p.id] ?? projectBaseResultCached(p);
    return [
      p.id,
      p.name,
      p.region,
      p.country,
      p.assetType,
      p.status,
      isCommitted(p) ? 'yes' : 'no',
      p.capitalCost,
      p.annualOperatingCost,
      p.annualOutputMWh,
      p.energyPricePerMWh,
      p.emissionsFactor,
      Math.round(p.annualOutputMWh * p.emissionsFactor),
      round2(r.npv),
      r.paybackYear ?? 'Not reached',
      r.levelizedCost !== null ? round2(r.levelizedCost) : '',
      Math.round(r.lifetimeEmissions),
      p.discountRate,
      'synthetic demonstration data',
    ];
  });
}

export function portfolioCsv(projects: Project[]): string {
  return toCsv([...PORTFOLIO_CSV_HEADERS], portfolioCsvRows(projects));
}

// ---------------------------------------------------------------------------
// Emissions
// ---------------------------------------------------------------------------

export function emissionsCsv(projects: Project[]): string {
  const headers = [
    'projectId',
    'name',
    'assetType',
    'status',
    'annualOutputMWh',
    'emissionsFactorTCO2ePerMWh',
    'annualOperationalEmissionsTCO2e',
    'lifetimeOperationalEmissionsTCO2e',
    'npvUsdM',
    'boundary',
    'dataClass',
  ];
  const rows = projects.map((p) => {
    const r = projectBaseResultCached(p);
    return [
      p.id,
      p.name,
      p.assetType,
      p.status,
      p.annualOutputMWh,
      p.emissionsFactor,
      Math.round(p.annualOutputMWh * p.emissionsFactor),
      Math.round(r.lifetimeEmissions),
      round2(r.npv),
      'Operational only (Scope 1 and 2 proxy, demonstration estimate). Excludes fuel combustion and value-chain emissions.',
      'synthetic demonstration data',
    ];
  });
  return toCsv(headers, rows);
}

// ---------------------------------------------------------------------------
// Scenarios and decisions
// ---------------------------------------------------------------------------

export function scenariosCsv(scenarios: Scenario[], projects: Project[]): string {
  const headers = [
    'scenarioId',
    'projectId',
    'projectName',
    'scenarioName',
    'isDemoPreset',
    'startYear',
    'analysisYears',
    'discountRate',
    'initialCapexUsdM',
    'capexAdjustment',
    'capitalRequirementUsdM',
    'annualOpexUsdM',
    'energyPriceUsdPerUnit',
    'annualOutputUnits',
    'volumeUnit',
    'demandGrowth',
    'outputDegradation',
    'carbonPriceUsdPerT',
    'emissionsIntensityTPerUnit',
    'constructionDelay',
    'npvUsdM',
    'totalDiscountedCashFlowUsdM',
    'paybackYear',
    'levelizedCostUsdPerUnit',
    'lifetimeOutputUnits',
    'lifetimeEmissionsTCO2e',
    'dataClass',
  ];
  const rows = scenarios.map((s) => {
    const r = resultForScenario(s, projects);
    const a = s.assumptions;
    const project = projects.find((p) => p.id === s.projectId);
    return [
      s.id,
      s.projectId,
      project?.name ?? '',
      s.name,
      s.isDemoPreset ? 'preset' : 'user',
      a.startYear,
      a.analysisYears,
      a.discountRate,
      a.initialCapex,
      a.capexAdjustment,
      round2(r.capitalRequirement),
      a.annualOpex,
      a.energyPrice,
      a.annualOutput,
      a.volumeUnit,
      a.demandGrowth,
      a.outputDegradation,
      a.carbonPrice,
      a.emissionsIntensity,
      a.constructionDelay,
      round2(r.npv),
      round2(r.totalDiscountedCashFlow),
      r.paybackYear ?? 'Not reached',
      r.levelizedCost !== null ? round2(r.levelizedCost) : '',
      Math.round(r.lifetimeOutput),
      Math.round(r.lifetimeEmissions),
      'model output from demonstration assumptions',
    ];
  });
  return toCsv(headers, rows);
}

export function decisionCsv(decision: Decision, scenarios: Scenario[], projects: Project[]): string {
  const headers = ['decisionId', 'title', 'status', 'scenarioId', 'scenarioName', 'npvUsdM', 'lifetimeEmissionsTCO2e', 'capitalRequirementUsdM', 'lifetimeOutputUnits'];
  const rows = decision.scenarioIds
    .map((sid) => scenarios.find((s) => s.id === sid))
    .filter((s): s is Scenario => Boolean(s))
    .map((s) => {
      const r = resultForScenario(s, projects);
      return [decision.id, decision.title, decision.status, s.id, s.name, round2(r.npv), Math.round(r.lifetimeEmissions), round2(r.capitalRequirement), Math.round(r.lifetimeOutput)];
    });
  return toCsv(headers, rows);
}

// ---------------------------------------------------------------------------
// Public facts, sources, activity, BP lab
// ---------------------------------------------------------------------------

export function factsCsv(facts: FactRecord[]): string {
  const headers = [
    'factId',
    'metricId',
    'metricName',
    'value',
    'originalValue',
    'unit',
    'periodLabel',
    'factType',
    'verification',
    'sourceId',
    'sourceSection',
    'publishedAt',
    'accountingBasis',
    'notes',
  ];
  const rows = facts.map((x) => [
    x.id,
    x.metricId,
    x.metricName,
    typeof x.value === 'object' && x.value !== null ? `${x.value.low}-${x.value.high}` : x.value,
    x.originalValue ?? '',
    x.unit,
    x.periodLabel,
    x.factType,
    x.verification,
    x.sourceId,
    x.sourceSection ?? '',
    x.publishedAt,
    x.accountingBasis ?? '',
    x.notes ?? '',
  ]);
  return toCsv(headers, rows);
}

export function sourcesCsv(sources: SourceRecord[]): string {
  const headers = ['sourceId', 'name', 'category', 'type', 'status', 'lastPublication', 'lastSuccessfulRefresh', 'extractedFacts', 'hasSnapshot', 'url', 'licenseTerms'];
  return toCsv(
    headers,
    sources.map((s) => [s.id, s.name, s.category, s.type, s.status, s.lastPublication, s.lastSuccessfulRefresh, s.extractedFacts, s.hasSnapshot ? 'yes' : 'no', s.url, s.licenseTerms]),
  );
}

export function activityCsv(activities: ActivityEntry[]): string {
  const headers = ['activityId', 'timestamp', 'type', 'entityType', 'entityId', 'entityLabel', 'persona', 'summary'];
  return toCsv(
    headers,
    activities.map((a) => [a.id, a.timestamp, a.type, a.entityType, a.entityId, a.entityLabel, a.persona, a.summary]),
  );
}

export function bpLabCsv(options: BpLabOption[], results: Record<string, ScenarioResult>): string {
  const headers = [
    'optionId',
    'optionName',
    'volumeUnit',
    'capitalRequirementUsdM',
    'npvUsdM',
    'paybackYear',
    'lifetimeOutput',
    'lifetimeOutputUnit',
    'lifetimeEmissionsTCO2e',
    'annualEmissionsTCO2e',
    'dataClass',
  ];
  return toCsv(
    headers,
    options.map((o) => {
      const r = results[o.id];
      return [
        o.id,
        o.name,
        o.assumptions.volumeUnit,
        round2(r.capitalRequirement),
        round2(r.npv),
        r.paybackYear ?? 'Not reached',
        round2(r.lifetimeOutput),
        fmtVolume(r.lifetimeOutput, o.assumptions.volumeUnit),
        Math.round(r.lifetimeEmissions),
        Math.round((r.years.find((y) => y.operatingYear === 1)?.emissions ?? 0)),
        'hypothetical illustrative option; model output',
      ];
    }),
  );
}

export function projectEligibility(p: Project): boolean {
  return isLevelizedCostEligible(p.assetType);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
