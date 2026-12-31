import { describe, expect, it } from 'vitest';
import { createInitialState } from '@/store/persistence';
import { VERIFIED_FACTS } from '@/domain/bpFacts';
import {
  allocationByAssetType,
  allocationByRegion,
  computePortfolioMetrics,
  isCommitted,
  portfolioEmissionsIntensity,
  portfolioEmissionsTrend,
  priorityDecisions,
  recommendedActions,
  seedBaselineMetrics,
  summarizeEmissions,
  summarizePortfolio,
} from '@/domain/portfolio';
import type { Project } from '@/types/models';

const state = createInitialState();

describe('seed workspace scale', () => {
  it('meets the minimum dataset requirements (18 projects, 6 regions, 12 scenarios, 5 decisions, 15 activities)', () => {
    expect(state.projects.length).toBeGreaterThanOrEqual(18);
    expect(new Set(state.projects.map((p) => p.region)).size).toBeGreaterThanOrEqual(6);
    expect(state.scenarios.length).toBeGreaterThanOrEqual(12);
    expect(state.decisions.length).toBeGreaterThanOrEqual(5);
    expect(state.activities.length).toBeGreaterThanOrEqual(15);
    expect(state.projects.some((p) => p.status === 'Proposal')).toBe(true);
    expect(state.projects.some((p) => isCommitted(p))).toBe(true);
  });

  it('marks every seeded project as demonstration data', () => {
    for (const p of state.projects) expect(p.isDemo).toBe(true);
  });

  it('initial state carries verified facts with per-source counts populated', () => {
    expect(state.facts).toHaveLength(VERIFIED_FACTS.length);
    expect(state.importedFacts).toEqual([]);
    expect(state.sources.reduce((s, x) => s + x.extractedFacts, 0)).toBe(VERIFIED_FACTS.length);
  });
});

describe('portfolio metrics', () => {
  const committed = state.projects.filter(isCommitted);
  const proposal = state.projects.find((p) => !isCommitted(p))!;

  it('excludes proposals from committed totals and counts them as pipeline', () => {
    const m = computePortfolioMetrics(state.projects);
    expect(m.pipelineCount).toBe(state.projects.length - committed.length);
    expect(m.projectCount).toBe(committed.length);
    expect(m.capitalCommitted).toBeCloseTo(committed.reduce((s, p) => s + p.capitalCost, 0), 6);
    expect(m.annualOutputMWh).toBeCloseTo(committed.reduce((s, p) => s + p.annualOutputMWh, 0), 6);
    expect(m.annualEmissions).toBeCloseTo(committed.reduce((s, p) => s + p.annualOutputMWh * p.emissionsFactor, 0), 4);
    expect(Number.isFinite(m.totalNpv)).toBe(true);
    expect(m.totalNpv).toBeGreaterThan(0);
  });

  it('adding a proposal copy does not change committed capital, output, emissions or NPV', () => {
    const copy: Project = { ...proposal, id: 'p-proposal-extra', name: 'Extra proposal copy' };
    const base = computePortfolioMetrics(state.projects);
    const withExtra = computePortfolioMetrics([...state.projects, copy]);
    expect(withExtra.pipelineCount).toBe(base.pipelineCount + 1);
    expect(withExtra.projectCount).toBe(base.projectCount);
    expect(withExtra.capitalCommitted).toBeCloseTo(base.capitalCommitted, 9);
    expect(withExtra.annualOutputMWh).toBeCloseTo(base.annualOutputMWh, 9);
    expect(withExtra.annualEmissions).toBeCloseTo(base.annualEmissions, 9);
    expect(withExtra.totalNpv).toBeCloseTo(base.totalNpv, 9);
  });

  it('is deterministic and matches the cached seed baseline', () => {
    const a = computePortfolioMetrics(state.projects);
    const b = computePortfolioMetrics(state.projects);
    expect(a).toEqual(b);
    expect(seedBaselineMetrics().capitalCommitted).toBeCloseTo(a.capitalCommitted, 9);
  });

  it('summarizes active and in-review decisions', () => {
    const s = summarizePortfolio(state.projects, state.decisions);
    expect(s.activeDecisions.every((d) => d.status !== 'Archived')).toBe(true);
    expect(s.decisionsInReview.every((d) => d.status === 'In review')).toBe(true);
    expect(s.capitalCommitted).toBeCloseTo(computePortfolioMetrics(state.projects).capitalCommitted, 9);
  });
});

describe('allocation and emissions', () => {
  it('allocates committed capital by region and asset type without double counting', () => {
    const metrics = computePortfolioMetrics(state.projects);
    const byRegion = allocationByRegion(state.projects);
    const byAsset = allocationByAssetType(state.projects);
    expect(byRegion.reduce((s, r) => s + r.capital, 0)).toBeCloseTo(metrics.capitalCommitted, 6);
    expect(byAsset.reduce((s, r) => s + r.capital, 0)).toBeCloseTo(metrics.capitalCommitted, 6);
    expect(byRegion.reduce((s, r) => s + r.projectCount, 0)).toBe(metrics.projectCount);
    expect(byAsset.reduce((s, r) => s + r.projectCount, 0)).toBe(metrics.projectCount);
    expect(byRegion.some((r) => r.projectCount > 0)).toBe(true);
  });

  it('includes proposals only when explicitly requested', () => {
    const committedCap = computePortfolioMetrics(state.projects).capitalCommitted;
    const allCap = state.projects.reduce((s, p) => s + p.capitalCost, 0);
    expect(allocationByRegion(state.projects, true).reduce((s, r) => s + r.capital, 0)).toBeCloseTo(allCap, 6);
    expect(allocationByAssetType(state.projects, true).reduce((s, r) => s + r.capital, 0)).toBeCloseTo(allCap, 6);
    expect(allCap).toBeGreaterThan(committedCap);
  });

  it('summarizes annual operational emissions for committed projects only', () => {
    const e = summarizeEmissions(state.projects);
    const m = computePortfolioMetrics(state.projects);
    expect(e.annualEmissions).toBeCloseTo(m.annualEmissions, 4);
    expect(e.annualOutputMWh).toBeCloseTo(m.annualOutputMWh, 6);
    expect(e.intensity).toBeCloseTo(m.annualEmissions / m.annualOutputMWh, 9);
    expect(e.intensity).toBeGreaterThan(0);
    expect(e.intensity).toBeLessThan(2);
    expect(e.summaryLine).toMatch(/modeled annual output/i);
    expect(e.summaryLine).toMatch(/estimated operational emissions/i);
    expect(e.byAsset.every((r) => r.projectCount > 0)).toBe(true);
    expect(portfolioEmissionsIntensity(state.projects)).toBeCloseTo(e.intensity, 9);
  });

  it('produces a modeled emissions trend with a value for every year in range', () => {
    const trend = portfolioEmissionsTrend(state.projects, 2025, 2040);
    expect(trend).toHaveLength(16);
    expect(trend.map((t) => t.year)).toEqual(Array.from({ length: 16 }, (_, i) => 2025 + i));
    expect(trend.every((t) => t.emissions >= 0)).toBe(true);
    expect(trend.some((t) => t.emissions > 0)).toBe(true);
  });
});

describe('priority decisions', () => {
  it('ranks active decisions by score and excludes archived ones', () => {
    const ranked = priorityDecisions(state.decisions, state.scenarios, state.projects);
    const active = state.decisions.filter((d) => d.status !== 'Archived');
    expect(ranked).toHaveLength(active.length);
    for (let i = 1; i < ranked.length; i++) expect(ranked[i - 1].score).toBeGreaterThanOrEqual(ranked[i].score);
    for (const p of ranked) {
      expect(p.score).toBeGreaterThanOrEqual(0);
      expect(p.score).toBeLessThanOrEqual(100);
      expect(p.reasons.length).toBeGreaterThan(0);
      expect(p.decision.status).not.toBe('Archived');
    }
    const archived = { ...state.decisions[0], id: 'd-archived-test', status: 'Archived' as const };
    const withArchived = priorityDecisions([...state.decisions, archived], state.scenarios, state.projects);
    expect(withArchived.some((p) => p.decision.id === 'd-archived-test')).toBe(false);
    expect(withArchived).toHaveLength(ranked.length);
  });
});

describe('persona recommended actions', () => {
  it('returns calculated actions for each persona and they differ by persona', () => {
    const exec = recommendedActions('executive', state.projects, state.scenarios, state.decisions, state.activities);
    const analyst = recommendedActions('analyst', state.projects, state.scenarios, state.decisions, state.activities);
    const pm = recommendedActions('project-manager', state.projects, state.scenarios, state.decisions, state.activities);
    expect(exec.length).toBeGreaterThan(0);
    expect(analyst.length).toBeGreaterThan(0);
    expect(pm.length).toBeGreaterThan(0);
    expect(exec.map((a) => a.id)).not.toEqual(analyst.map((a) => a.id));
    expect(analyst.map((a) => a.id)).not.toEqual(pm.map((a) => a.id));
    for (const a of [...exec, ...analyst, ...pm]) {
      expect(a.route.startsWith('/')).toBe(true);
      expect(a.label.length).toBeGreaterThan(3);
      expect(a.detail.length).toBeGreaterThan(10);
    }
  });
});
