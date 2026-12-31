// Portfolio aggregation and derived decision-support logic. Every number comes from the
// financial engine or the seeded project registry so all pages stay consistent.

import type {
  ActivityEntry,
  AssetType,
  Decision,
  PersonaId,
  Project,
  RegionId,
  Scenario,
  ScenarioResult,
  SensitivityRow,
} from '@/types/models';
import { ASSET_TYPES, REGIONS } from '@/types/models';
import { computeSensitivity, runScenario } from '@/domain/finance';
import { baseAssumptionsForProject, buildProjects, isLevelizedCostEligible, resultForScenario } from '@/domain/seed';
import { fmtEmissions, fmtMWh, fmtPct, fmtUsdM } from '@/domain/format';

export function isCommitted(p: Project): boolean {
  return p.status !== 'Proposal';
}

export interface PortfolioMetrics {
  totalNpv: number;
  capitalCommitted: number;
  annualOutputMWh: number;
  annualEmissions: number;
  projectCount: number;
  pipelineCount: number;
}

export function computePortfolioMetrics(projects: Project[]): PortfolioMetrics {
  let totalNpv = 0;
  let capitalCommitted = 0;
  let annualOutputMWh = 0;
  let annualEmissions = 0;
  let projectCount = 0;
  let pipelineCount = 0;
  for (const p of projects) {
    if (!isCommitted(p)) {
      pipelineCount++;
      continue;
    }
    projectCount++;
    const r = runScenario(`base-${p.id}`, baseAssumptionsForProject(p), { levelizedCostEligible: isLevelizedCostEligible(p.assetType) });
    totalNpv += r.npv;
    capitalCommitted += p.capitalCost;
    annualOutputMWh += p.annualOutputMWh;
    annualEmissions += p.annualOutputMWh * p.emissionsFactor;
  }
  return { totalNpv, capitalCommitted, annualOutputMWh, annualEmissions, projectCount, pipelineCount };
}

let seedBaselineCache: PortfolioMetrics | null = null;
export function seedBaselineMetrics(): PortfolioMetrics {
  if (!seedBaselineCache) seedBaselineCache = computePortfolioMetrics(buildProjects());
  return seedBaselineCache;
}

export interface PortfolioSummary extends PortfolioMetrics {
  decisionsInReview: Decision[];
  activeDecisions: Decision[];
  baseline: PortfolioMetrics;
}

export function summarizePortfolio(projects: Project[], decisions: Decision[]): PortfolioSummary {
  const m = computePortfolioMetrics(projects);
  return {
    ...m,
    decisionsInReview: decisions.filter((d) => d.status === 'In review'),
    activeDecisions: decisions.filter((d) => d.status !== 'Archived'),
    baseline: seedBaselineMetrics(),
  };
}

/** Cumulative modeled value by project start-year cohort, used for KPI sparklines. */
export function cohortCumulative(projects: Project[], key: 'capitalCost' | 'annualOutputMWh' | 'npv'): Array<{ year: number; value: number }> {
  const committed = projects.filter(isCommitted);
  const byYear = new Map<number, number>();
  for (const p of committed) {
    let value = 0;
    if (key === 'capitalCost') value = p.capitalCost;
    else if (key === 'annualOutputMWh') value = p.annualOutputMWh;
    else value = projectBaseResultSafe(p).npv;
    byYear.set(p.startYear, (byYear.get(p.startYear) ?? 0) + value);
  }
  const years = [...byYear.keys()].sort((a, b) => a - b);
  let running = 0;
  return years.map((y) => {
    running += byYear.get(y)!;
    return { year: y, value: key === 'annualOutputMWh' ? running / 1_000_000 : running };
  });
}

function projectBaseResultSafe(p: Project): ScenarioResult {
  return runScenario(`base-${p.id}`, baseAssumptionsForProject(p), { levelizedCostEligible: isLevelizedCostEligible(p.assetType) });
}

export function projectBaseResultCached(p: Project): ScenarioResult {
  return projectBaseResultSafe(p);
}

export function projectRegionLabel(p: Project): string {
  return `${p.country} · ${p.region}`;
}

// ---------------------------------------------------------------------------
// Risk indicator
// ---------------------------------------------------------------------------

const ASSET_VOLATILITY: Record<AssetType, number> = {
  'Offshore wind': 0.6,
  'Onshore wind': 0.4,
  Solar: 0.42,
  'Battery storage': 0.8,
  'Gas generation': 0.9,
  'Energy infrastructure': 0.45,
  'Charging infrastructure': 0.85,
};

const STATUS_RISK: Record<Project['status'], number> = {
  Proposal: 1,
  'Under review': 0.75,
  'Active development': 0.5,
  Operating: 0.25,
};

export interface RiskIndicator {
  score: number;
  level: 'Low' | 'Medium' | 'High';
  drivers: string[];
  topSensitivity: SensitivityRow | null;
}

export function projectRisk(p: Project): RiskIndicator {
  const a = baseAssumptionsForProject(p);
  const sens = computeSensitivity(`risk-${p.id}`, a, { levelizedCostEligible: isLevelizedCostEligible(p.assetType) });
  const base = runScenario(`risk-${p.id}`, a, { levelizedCostEligible: isLevelizedCostEligible(p.assetType) });
  const top = sens[0] ?? null;
  const volatility = top ? Math.min(1.2, Math.abs(top.swing) / Math.max(50, Math.abs(base.npv))) : 0.3;
  const asset = ASSET_VOLATILITY[p.assetType] ?? 0.5;
  const status = STATUS_RISK[p.status];
  const scale = Math.min(1, p.capitalCost / 2000);
  const raw = 42 * Math.min(1, volatility) + 22 * asset + 20 * status + 16 * scale;
  const score = Math.round(Math.max(0, Math.min(100, raw)));
  const level: RiskIndicator['level'] = score >= 60 ? 'High' : score >= 40 ? 'Medium' : 'Low';
  const drivers: string[] = [];
  if (top) drivers.push(`${top.input} drives the widest NPV swing (${fmtUsdM(top.swing)} across ±20%)`);
  drivers.push(`${p.assetType} class volatility ${Math.round(asset * 100)}/100`);
  drivers.push(`Stage risk: ${p.status}`);
  return { score, level, drivers, topSensitivity: top };
}

// ---------------------------------------------------------------------------
// Priority decisions
// ---------------------------------------------------------------------------

export interface PriorityDecision {
  decision: Decision;
  score: number;
  valueAtStake: number;
  spreadPct: number | null;
  statusWeight: number;
  reasons: string[];
}

const STATUS_WEIGHT: Record<Decision['status'], number> = {
  'In review': 1,
  'Changes requested': 0.85,
  Draft: 0.6,
  'Approved for further assessment': 0.35,
  Archived: 0,
};

export function priorityDecisions(decisions: Decision[], scenarios: Scenario[], projects: Project[]): PriorityDecision[] {
  const active = decisions.filter((d) => d.status !== 'Archived');
  const items = active.map((d) => {
    const results = d.scenarioIds
      .map((sid) => scenarios.find((s) => s.id === sid))
      .filter((s): s is Scenario => Boolean(s))
      .map((s) => ({ scenarioId: s.id, name: s.name, result: resultForScenario(s, projects) }));
    const npvs = results.map((r) => r.result.npv);
    const maxNpv = npvs.length ? Math.max(...npvs) : 0;
    const minNpv = npvs.length ? Math.min(...npvs) : 0;
    const spreadPct = npvs.length > 1 && maxNpv > 0 ? (maxNpv - minNpv) / maxNpv : null;
    return { decision: d, valueAtStake: Math.max(0, maxNpv), spreadPct, statusWeight: STATUS_WEIGHT[d.status] };
  });
  const maxValue = Math.max(1, ...items.map((i) => i.valueAtStake));
  const out: PriorityDecision[] = items.map((i) => {
    const valueNorm = i.valueAtStake / maxValue;
    const spreadNorm = Math.max(0, Math.min(1, i.spreadPct ?? 0.25));
    const score = Math.round((0.45 * i.statusWeight + 0.33 * valueNorm + 0.22 * spreadNorm) * 100);
    const reasons: string[] = [i.decision.status];
    if (i.valueAtStake > 0) reasons.push(`${fmtUsdM(i.valueAtStake)} modeled NPV at stake`);
    if (i.spreadPct !== null) reasons.push(`${fmtPct(i.spreadPct, 1)} scenario spread`);
    return { ...i, score, reasons };
  });
  return out.sort((a, b) => b.score - a.score || b.decision.updatedAt.localeCompare(a.decision.updatedAt));
}

// ---------------------------------------------------------------------------
// Persona-specific recommended actions (calculated)
// ---------------------------------------------------------------------------

export interface RecommendedAction {
  id: string;
  label: string;
  detail: string;
  route: string;
  tone: 'lime' | 'amber' | 'sky';
}

export function recommendedActions(
  persona: PersonaId,
  projects: Project[],
  scenarios: Scenario[],
  decisions: Decision[],
  activities: ActivityEntry[],
): RecommendedAction[] {
  const summary = summarizePortfolio(projects, decisions);
  const prio = priorityDecisions(decisions, scenarios, projects);
  const actions: RecommendedAction[] = [];

  if (persona === 'executive') {
    if (prio.length > 0) {
      const top = prio[0];
      actions.push({
        id: 'exec-top-decision',
        label: `Review “${top.decision.title.split('—')[0].trim()}”`,
        detail: `Highest priority score (${top.score}/100): ${top.reasons.join(' · ')}.`,
        route: `/decisions/${top.decision.id}`,
        tone: 'lime',
      });
    }
    const pipeline = summary.pipelineCount;
    actions.push({
      id: 'exec-allocation',
      label: 'Review portfolio allocation by asset class',
      detail: `${summary.projectCount} committed projects with ${fmtUsdM(summary.capitalCommitted)} capital and modeled NPV of ${fmtUsdM(summary.totalNpv)}. ${pipeline} proposals remain uncommitted.`,
      route: '/portfolio',
      tone: 'sky',
    });
    const archived = decisions.filter((d) => d.status === 'Archived').length;
    actions.push({
      id: 'exec-brief',
      label: 'Generate the source-grounded executive brief',
      detail: 'Combines verified Q3 2026 public facts, strategy targets and clearly labeled scenario findings.',
      route: '/reports?type=executive-brief',
      tone: 'amber',
    });
    void archived;
  } else if (persona === 'analyst') {
    const featured = scenarios.find((s) => s.id === 's01') ?? scenarios[0];
    if (featured) {
      const project = projects.find((p) => p.id === featured.projectId);
      const sens = computeSensitivity(featured.id, featured.assumptions, { levelizedCostEligible: isLevelizedCostEligible(project?.assetType ?? 'Solar') });
      const topSens = sens[0];
      actions.push({
        id: 'analyst-sensitivity',
        label: `Inspect sensitivity for ${project?.name ?? featured.name}`,
        detail: topSens ? `Largest modeled driver: ${topSens.input} (${fmtUsdM(topSens.swing)} NPV swing across ±20%).` : 'Open the sensitivity panel.',
        route: `/scenario-lab/${featured.id}?tab=sensitivity`,
        tone: 'lime',
      });
    }
    actions.push({
      id: 'analyst-compare',
      label: 'Compare Base Case against Capital Cost Pressure',
      detail: 'Check how the capex overrun and one-year delay change NPV, payback and capital efficiency.',
      route: '/scenario-lab/compare?ids=s01,s03',
      tone: 'sky',
    });
    actions.push({
      id: 'analyst-carbon',
      label: 'Stress-test the Gulf Horizon gas case at a higher carbon price',
      detail: 'Gas generation carries 0.37 tCO2e/MWh, the highest emissions intensity in the demo portfolio.',
      route: '/scenario-lab/s13?tab=stress',
      tone: 'amber',
    });
  } else {
    const atRisk: Array<{ project: Project; milestone: string; due: string }> = [];
    projects.forEach((p) => {
      p.milestones.forEach((m) => {
        if (m.status === 'at-risk') atRisk.push({ project: p, milestone: m.label, due: m.dueDate });
      });
    });
    if (atRisk.length > 0) {
      actions.push({
        id: 'pm-at-risk',
        label: `Follow up on ${atRisk.length} at-risk milestone${atRisk.length > 1 ? 's' : ''}`,
        detail: atRisk.slice(0, 3).map((x) => `${x.project.name}: ${x.milestone} (due ${x.due})`).join('; '),
        route: `/portfolio/${atRisk[0].project.id}`,
        tone: 'amber',
      });
    }
    const changes = decisions.find((d) => d.status === 'Changes requested');
    if (changes) {
      actions.push({
        id: 'pm-changes',
        label: `Respond to changes requested on ${changes.id.toUpperCase()}`,
        detail: changes.reviewNotes[changes.reviewNotes.length - 1]?.text ?? 'Update evidence and resubmit.',
        route: `/decisions/${changes.id}`,
        tone: 'lime',
      });
    }
    const upcoming = projects
      .filter((p) => p.status === 'Active development' || p.status === 'Under review')
      .flatMap((p) => p.milestones.filter((m) => m.status === 'on-track').map((m) => ({ p, m })))
      .sort((x, y) => x.m.dueDate.localeCompare(y.m.dueDate));
    if (upcoming.length > 0) {
      actions.push({
        id: 'pm-next-gate',
        label: `Prepare evidence for ${upcoming[0].p.name}: ${upcoming[0].m.label}`,
        detail: `Next on-track gate due ${upcoming[0].m.dueDate} for a ${upcoming[0].p.status.toLowerCase()} asset.`,
        route: `/portfolio/${upcoming[0].p.id}`,
        tone: 'sky',
      });
    }
  }
  void activities;
  return actions;
}

// ---------------------------------------------------------------------------
// Grouping helpers
// ---------------------------------------------------------------------------

export function groupBy<T, K extends string>(items: T[], key: (item: T) => K): Record<K, T[]> {
  const out = {} as Record<K, T[]>;
  for (const item of items) {
    const k = key(item);
    (out[k] ||= []).push(item);
  }
  return out;
}

export interface AllocationRow {
  assetType: AssetType;
  capital: number;
  npv: number;
  outputMWh: number;
  emissions: number;
  projectCount: number;
}

export function allocationByAssetType(projects: Project[], includeProposals = false): AllocationRow[] {
  const rows: AllocationRow[] = ASSET_TYPES.map((at) => ({ assetType: at, capital: 0, npv: 0, outputMWh: 0, emissions: 0, projectCount: 0 }));
  const index = new Map(rows.map((r) => [r.assetType, r]));
  for (const p of projects) {
    if (!includeProposals && !isCommitted(p)) continue;
    const row = index.get(p.assetType)!;
    row.capital += p.capitalCost;
    row.npv += projectBaseResultSafe(p).npv;
    row.outputMWh += p.annualOutputMWh;
    row.emissions += p.annualOutputMWh * p.emissionsFactor;
    row.projectCount++;
  }
  return rows;
}

export function allocationByRegion(projects: Project[], includeProposals = false): Array<{ region: RegionId; capital: number; npv: number; projectCount: number }> {
  return REGIONS.map((region) => {
    const list = projects.filter((p) => p.region === region && (includeProposals || isCommitted(p)));
    return {
      region,
      capital: list.reduce((s, p) => s + p.capitalCost, 0),
      npv: list.reduce((s, p) => s + projectBaseResultSafe(p).npv, 0),
      projectCount: list.length,
    };
  });
}

/** Modeled operational emissions by calendar year across committed projects (base economics). */
export function portfolioEmissionsTrend(projects: Project[], fromYear = 2025, toYear = 2040): Array<{ year: number; emissions: number }> {
  const totals = new Map<number, number>();
  for (let y = fromYear; y <= toYear; y++) totals.set(y, 0);
  for (const p of projects) {
    if (!isCommitted(p)) continue;
    const r = projectBaseResultSafe(p);
    for (const y of r.years) {
      if (y.calendarYear >= fromYear && y.calendarYear <= toYear && y.emissions > 0) {
        totals.set(y.calendarYear, (totals.get(y.calendarYear) ?? 0) + y.emissions);
      }
    }
  }
  return [...totals.entries()].map(([year, emissions]) => ({ year, emissions }));
}

export function portfolioEmissionsIntensity(projects: Project[]): number {
  let emissions = 0;
  let output = 0;
  for (const p of projects) {
    if (!isCommitted(p)) continue;
    emissions += p.annualOutputMWh * p.emissionsFactor;
    output += p.annualOutputMWh;
  }
  return output > 0 ? emissions / output : 0;
}

export function summarizeEmissions(projects: Project[]) {
  const committed = projects.filter(isCommitted);
  let annual = 0;
  let output = 0;
  const byAsset = allocationByAssetType(projects).filter((r) => r.projectCount > 0);
  committed.forEach((p) => {
    annual += p.annualOutputMWh * p.emissionsFactor;
    output += p.annualOutputMWh;
  });
  return {
    annualEmissions: annual,
    annualOutputMWh: output,
    intensity: output > 0 ? annual / output : 0,
    byAsset,
    summaryLine: `${fmtMWh(output)} of modeled annual output producing ${fmtEmissions(annual)} of estimated operational emissions.`,
  };
}
