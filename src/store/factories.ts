import type {
  ActivityEntry,
  ActivityType,
  AssetType,
  Decision,
  EntityType,
  PersonaId,
  PriorityMode,
  PriorityWeights,
  Project,
  ProjectStatus,
  RegionId,
  Scenario,
  ScenarioAssumptions,
  ScenarioTemplateKey,
} from '@/types/models';
import { assumptionsFromTemplate, baseAssumptionsForProject, buildMilestonesForNewProject, resultForScenario, riskLibraryFor } from '@/domain/seed';
import { buildRecommendation, PRIORITY_PRESETS } from '@/domain/scoring';
import { regionProfile } from '@/domain/regions';

export interface Meta {
  persona: PersonaId;
  nowIso: string;
}

export function nextId(prefix: string, existing: string[], pad = 0): string {
  const re = new RegExp(`^${prefix}(\\d+)$`);
  let max = 0;
  for (const id of existing) {
    const m = id.match(re);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}${String(max + 1).padStart(pad, '0')}`;
}

export function nextActivityId(activities: ActivityEntry[]): string {
  return nextId('a', activities.map((a) => a.id), 2);
}

export function makeActivity(
  meta: Meta,
  existing: ActivityEntry[],
  input: { type: ActivityType; entityType: EntityType; entityId: string; entityLabel: string; summary: string },
): ActivityEntry {
  return {
    id: nextActivityId(existing),
    type: input.type,
    entityType: input.entityType,
    entityId: input.entityId,
    entityLabel: input.entityLabel,
    persona: meta.persona,
    timestamp: meta.nowIso,
    summary: input.summary,
  };
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export interface ProjectInput {
  name: string;
  region: RegionId;
  country: string;
  assetType: AssetType;
  status: ProjectStatus;
  capitalCost: number;
  annualOperatingCost: number;
  annualOutputMWh: number;
  energyPricePerMWh: number;
  emissionsFactor: number;
  startYear: number;
  analysisYears: number;
  discountRate: number;
  opexInflation?: number;
  carbonPrice?: number;
  description?: string;
  sponsor?: string;
  latitude?: number;
  longitude?: number;
}

export function validateProjectInput(input: ProjectInput): string | null {
  if (!input.name || input.name.trim().length < 3) return 'Project name must be at least 3 characters.';
  if (!input.country || input.country.trim().length < 2) return 'Country is required.';
  if (!Number.isFinite(input.capitalCost) || input.capitalCost <= 0 || input.capitalCost > 100000) return 'Capital cost must be greater than 0 and at most 100,000 USD million.';
  if (!Number.isFinite(input.annualOperatingCost) || input.annualOperatingCost < 0) return 'Annual operating cost cannot be negative.';
  if (!Number.isFinite(input.annualOutputMWh) || input.annualOutputMWh <= 0) return 'Annual output must be greater than 0 MWh.';
  if (!Number.isFinite(input.energyPricePerMWh) || input.energyPricePerMWh <= 0) return 'Energy price must be greater than 0 USD/MWh.';
  if (!Number.isFinite(input.emissionsFactor) || input.emissionsFactor < 0 || input.emissionsFactor > 2) return 'Emissions factor must be between 0 and 2 tCO2e/MWh.';
  if (!Number.isInteger(input.startYear) || input.startYear < 2025 || input.startYear > 2045) return 'Start year must be a whole year between 2025 and 2045.';
  if (!Number.isInteger(input.analysisYears) || input.analysisYears < 1 || input.analysisYears > 40) return 'Analysis horizon must be between 1 and 40 years.';
  if (!Number.isFinite(input.discountRate) || input.discountRate < 0 || input.discountRate > 0.4) return 'Discount rate must be between 0% and 40%.';
  if (input.carbonPrice !== undefined && (!Number.isFinite(input.carbonPrice) || input.carbonPrice < 0)) return 'Carbon price cannot be negative.';
  if (input.opexInflation !== undefined && (!Number.isFinite(input.opexInflation) || input.opexInflation < 0 || input.opexInflation > 0.2)) return 'Operating cost inflation must be between 0% and 20%.';
  return null;
}

export function buildProject(meta: Meta, existing: Project[], input: ProjectInput): Project {
  const error = validateProjectInput(input);
  if (error) throw new Error(error);
  const id = nextId('p', existing.map((p) => p.id));
  const idx = existing.length;
  const focus = regionProfile(input.region).focus;
  const jitterLat = ((idx % 5) - 2) * 1.6;
  const jitterLon = (((idx * 3) % 7) - 3) * 1.9;
  const milestones = buildMilestonesForNewProject({ id, status: input.status, startYear: input.startYear }, idx);
  return {
    id,
    name: input.name.trim(),
    region: input.region,
    country: input.country.trim(),
    latitude: input.latitude ?? Math.max(-60, Math.min(70, focus.latitude + jitterLat)),
    longitude: input.longitude ?? Math.max(-170, Math.min(180, focus.longitude + jitterLon)),
    assetType: input.assetType,
    status: input.status,
    currency: 'USD',
    capitalCost: input.capitalCost,
    annualOperatingCost: input.annualOperatingCost,
    annualOutputMWh: input.annualOutputMWh,
    energyPricePerMWh: input.energyPricePerMWh,
    emissionsFactor: input.emissionsFactor,
    startYear: input.startYear,
    analysisYears: input.analysisYears,
    discountRate: input.discountRate,
    opexInflation: input.opexInflation ?? 0.02,
    carbonPrice: input.carbonPrice ?? 30,
    description: input.description?.trim() || 'Demonstration portfolio asset created inside EDI. Synthetic data — not a BP asset.',
    sponsor: input.sponsor?.trim() || 'EDI Demo Portfolio',
    milestones,
    risks: riskLibraryFor(input.assetType),
    createdAt: meta.nowIso,
    updatedAt: meta.nowIso,
    isDemo: true,
  };
}

export function makeNewProject(meta: Meta, existing: Project[], activities: ActivityEntry[], input: ProjectInput): { project: Project; activity: ActivityEntry } {
  const project = buildProject(meta, existing, input);
  const activity = makeActivity(meta, activities, {
    type: 'project.created',
    entityType: 'project',
    entityId: project.id,
    entityLabel: project.name,
    summary: `Added demonstration project ${project.name} (${project.region}, ${project.assetType}, ${project.status}).`,
  });
  return { project, activity };
}

export function makeDuplicatedProject(meta: Meta, existing: Project[], activities: ActivityEntry[], source: Project): { project: Project; activity: ActivityEntry } {
  const id = nextId('p', existing.map((p) => p.id));
  const copy: Project = {
    ...source,
    id,
    name: `${source.name} (copy)`,
    milestones: source.milestones.map((m, i) => ({ ...m, id: `${id}-m${i + 1}` })),
    risks: source.risks.map((r) => ({ ...r })),
    createdAt: meta.nowIso,
    updatedAt: meta.nowIso,
    isDemo: true,
  };
  const activity = makeActivity(meta, activities, {
    type: 'project.duplicated',
    entityType: 'project',
    entityId: id,
    entityLabel: copy.name,
    summary: `Duplicated ${source.name} as ${copy.name}. New project starts without scenarios.`,
  });
  return { project: copy, activity };
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

export function makeScenarioFromTemplate(
  meta: Meta,
  existing: Scenario[],
  activities: ActivityEntry[],
  project: Project,
  templateKey: ScenarioTemplateKey,
  nameOverride?: string,
): { scenario: Scenario; activity: ActivityEntry } {
  const id = nextId('s', existing.map((s) => s.id));
  const tpl = assumptionsFromTemplate(project, templateKey);
  const scenario: Scenario = {
    id,
    projectId: project.id,
    name: nameOverride?.trim() || tpl.name,
    description: tpl.description,
    assumptions: tpl.assumptions,
    isDemoPreset: false,
    templateKey,
    mode: 'portfolio',
    createdAt: meta.nowIso,
    updatedAt: meta.nowIso,
  };
  const activity = makeActivity(meta, activities, {
    type: 'scenario.created',
    entityType: 'scenario',
    entityId: id,
    entityLabel: `${project.name} · ${scenario.name}`,
    summary: `Created ${scenario.name} scenario for ${project.name} from template "${tpl.name}".`,
  });
  return { scenario, activity };
}

export function makeScenarioFromProjectBase(
  meta: Meta,
  existing: Scenario[],
  activities: ActivityEntry[],
  project: Project,
  name: string,
  description?: string,
): { scenario: Scenario; activity: ActivityEntry } {
  const id = nextId('s', existing.map((s) => s.id));
  const scenario: Scenario = {
    id,
    projectId: project.id,
    name: name.trim(),
    description: description?.trim() || `Uses the current submitted assumptions of ${project.name}.`,
    assumptions: baseAssumptionsForProject(project),
    isDemoPreset: false,
    templateKey: 'base',
    mode: 'portfolio',
    createdAt: meta.nowIso,
    updatedAt: meta.nowIso,
  };
  const activity = makeActivity(meta, activities, {
    type: 'scenario.created',
    entityType: 'scenario',
    entityId: id,
    entityLabel: `${project.name} · ${scenario.name}`,
    summary: `Created scenario "${scenario.name}" from project ${project.name}.`,
  });
  return { scenario, activity };
}

export function makeDuplicatedScenario(
  meta: Meta,
  existing: Scenario[],
  activities: ActivityEntry[],
  source: Scenario,
  projects: Project[],
): { scenario: Scenario; activity: ActivityEntry } {
  const project = projects.find((p) => p.id === source.projectId);
  if (!project) throw new Error('The project for this scenario no longer exists.');
  const id = nextId('s', existing.map((s) => s.id));
  const scenario: Scenario = {
    ...source,
    id,
    name: `${source.name} (copy)`,
    description: `Copy of ${source.name}. ${source.description}`,
    assumptions: { ...source.assumptions },
    isDemoPreset: false,
    createdAt: meta.nowIso,
    updatedAt: meta.nowIso,
  };
  const activity = makeActivity(meta, activities, {
    type: 'scenario.created',
    entityType: 'scenario',
    entityId: id,
    entityLabel: `${project.name} · ${scenario.name}`,
    summary: `Duplicated scenario ${source.name} as ${scenario.name} for ${project.name}.`,
  });
  return { scenario, activity };
}

export interface ScenarioDraft {
  name: string;
  description: string;
  assumptions: ScenarioAssumptions;
}

export function validateScenarioDraft(draft: ScenarioDraft): string[] {
  const errors: string[] = [];
  const a = draft.assumptions;
  if (!draft.name || draft.name.trim().length < 2) errors.push('Scenario name must be at least 2 characters.');
  if (!Number.isInteger(a.startYear) || a.startYear < 2025 || a.startYear > 2045) errors.push('Start year must be a whole year between 2025 and 2045.');
  if (!Number.isInteger(a.analysisYears) || a.analysisYears < 1 || a.analysisYears > 40) errors.push('Analysis horizon must be between 1 and 40 years.');
  if (!Number.isFinite(a.discountRate) || a.discountRate < 0 || a.discountRate > 0.4) errors.push('Discount rate must be between 0% and 40%.');
  if (!Number.isFinite(a.initialCapex) || a.initialCapex <= 0) errors.push('Initial capital cost must be greater than 0.');
  if (!Number.isFinite(a.capexAdjustment) || a.capexAdjustment < -0.5 || a.capexAdjustment > 1.5) errors.push('Capex adjustment must be between −50% and +150%.');
  if (!Number.isFinite(a.annualOpex) || a.annualOpex < 0) errors.push('Annual operating cost cannot be negative.');
  if (!Number.isFinite(a.opexInflation) || a.opexInflation < 0 || a.opexInflation > 0.2) errors.push('Operating cost inflation must be between 0% and 20%.');
  if (!Number.isFinite(a.energyPrice) || a.energyPrice <= 0) errors.push('Energy price must be greater than 0.');
  if (!Number.isFinite(a.annualOutput) || a.annualOutput < 0) errors.push('Annual output cannot be negative. Use 0 to model an asset that never produces.');
  if (!Number.isFinite(a.demandGrowth) || a.demandGrowth < -0.2 || a.demandGrowth > 0.2) errors.push('Demand growth must be between −20% and +20%.');
  if (!Number.isFinite(a.outputDegradation) || a.outputDegradation < 0 || a.outputDegradation > 0.25) errors.push('Output degradation must be between 0% and 25%.');
  if (!Number.isFinite(a.carbonPrice) || a.carbonPrice < 0 || a.carbonPrice > 500) errors.push('Carbon price must be between 0 and 500 USD/tCO2e.');
  if (!Number.isFinite(a.emissionsIntensity) || a.emissionsIntensity < 0 || a.emissionsIntensity > 2) errors.push('Emissions intensity must be between 0 and 2 tCO2e per unit.');
  if (!Number.isInteger(a.constructionDelay) || a.constructionDelay < 0 || a.constructionDelay > 10) errors.push('Construction delay must be a whole number of years between 0 and 10.');
  return errors;
}

/** Non-blocking warnings: the scenario can still be saved and computed. */
export function scenarioWarnings(draft: ScenarioDraft): string[] {
  const warnings: string[] = [];
  const a = draft.assumptions;
  if (a.annualOutput === 0) {
    warnings.push('Annual output is 0. The model will still compute, but revenue, levelized cost, capital efficiency and payback will be unavailable.');
  }
  if (a.constructionDelay >= a.analysisYears) {
    warnings.push('Construction delay is at least as long as the analysis horizon, so there are no operating years and NPV equals the negative capital requirement.');
  }
  if (a.carbonPrice === 0) warnings.push('Carbon price is 0, so the carbon cost line and carbon-price sensitivity have no modeled effect.');
  return warnings;
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export function recommendationFor(scenarioIds: string[], scenarios: Scenario[], projects: Project[], weights: PriorityWeights, mode: PriorityMode, nowIso: string) {
  const items = scenarioIds
    .map((sid) => scenarios.find((s) => s.id === sid))
    .filter((s): s is Scenario => Boolean(s))
    .map((s) => ({ scenarioId: s.id, name: s.name, result: resultForScenario(s, projects) }));
  return buildRecommendation(items, weights, mode, nowIso, 'No scenarios linked. Add at least one scenario to generate a recommendation.');
}

export function refreshDecision(decision: Decision, scenarios: Scenario[], projects: Project[], nowIso: string): Decision {
  if (decision.scenarioIds.length === 0) return decision;
  const detail = recommendationFor(
    decision.scenarioIds,
    scenarios,
    projects,
    decision.priorityWeights,
    decision.priorityMode,
    nowIso,
  );
  return { ...decision, recommendation: detail.snapshot };
}

export function refreshDecisions(decisions: Decision[], scenarios: Scenario[], projects: Project[], nowIso: string): Decision[] {
  return decisions.map((d) => refreshDecision(d, scenarios, projects, nowIso));
}

export interface DecisionInput {
  title: string;
  businessQuestion: string;
  projectIds: string[];
  scenarioIds: string[];
  priorityMode: PriorityMode;
  priorityWeights?: PriorityWeights;
}

export function makeNewDecision(
  meta: Meta,
  existing: Decision[],
  activities: ActivityEntry[],
  scenarios: Scenario[],
  projects: Project[],
  input: DecisionInput,
): { decision: Decision; activity: ActivityEntry } {
  if (!input.title || input.title.trim().length < 4) throw new Error('Decision title must be at least 4 characters.');
  if (!input.businessQuestion || input.businessQuestion.trim().length < 10) throw new Error('Describe the business question in at least 10 characters.');
  if (input.scenarioIds.length === 0) throw new Error('Link at least one scenario to the decision.');
  const id = nextId('d', existing.map((d) => d.id), 2);
  const weights = input.priorityWeights ?? { ...PRIORITY_PRESETS[input.priorityMode].weights };
  const rec = recommendationFor(input.scenarioIds, scenarios, projects, weights, input.priorityMode, meta.nowIso);
  const title = input.title.trim();
  const activity = makeActivity(meta, activities, {
    type: 'decision.created',
    entityType: 'decision',
    entityId: id,
    entityLabel: title,
    summary: `Created decision ${id.toUpperCase()} “${title}” linking ${input.scenarioIds.length} scenario${input.scenarioIds.length === 1 ? '' : 's'}.`,
  });
  const decision: Decision = {
    id,
    title,
    businessQuestion: input.businessQuestion.trim(),
    projectIds: [...new Set(input.projectIds)],
    scenarioIds: [...new Set(input.scenarioIds)],
    priorityWeights: weights,
    priorityMode: input.priorityMode,
    recommendation: rec.snapshot,
    status: 'Draft',
    reviewNotes: [],
    activityIds: [activity.id],
    createdAt: meta.nowIso,
    updatedAt: meta.nowIso,
  };
  return { decision, activity };
}
