// Typed domain models shared across the EDI platform.
// Two distinct registries live here by design: synthetic demonstration data
// (Project / Scenario / Decision) and verified public BP records (FactRecord / PublicAsset / SourceRecord).

export type PersonaId = 'executive' | 'analyst' | 'project-manager';

export interface Persona {
  id: PersonaId;
  label: string;
  shortLabel: string;
  description: string;
  homeRoute: string;
}

// ---------------------------------------------------------------------------
// Demonstration portfolio (synthetic)
// ---------------------------------------------------------------------------

export type RegionId =
  | 'Europe'
  | 'North America'
  | 'Asia Pacific'
  | 'Middle East'
  | 'South America'
  | 'Africa';

export const REGIONS: RegionId[] = [
  'Europe',
  'North America',
  'Asia Pacific',
  'Middle East',
  'South America',
  'Africa',
];

export type AssetType =
  | 'Offshore wind'
  | 'Onshore wind'
  | 'Solar'
  | 'Battery storage'
  | 'Gas generation'
  | 'Energy infrastructure'
  | 'Charging infrastructure';

export const ASSET_TYPES: AssetType[] = [
  'Offshore wind',
  'Onshore wind',
  'Solar',
  'Battery storage',
  'Gas generation',
  'Energy infrastructure',
  'Charging infrastructure',
];

export type ProjectStatus = 'Proposal' | 'Active development' | 'Under review' | 'Operating';

export const PROJECT_STATUSES: ProjectStatus[] = [
  'Proposal',
  'Active development',
  'Under review',
  'Operating',
];

export interface Milestone {
  id: string;
  label: string;
  dueDate: string;
  status: 'complete' | 'on-track' | 'at-risk' | 'pending';
}

export interface RiskFactor {
  label: string;
  likelihood: 'Low' | 'Medium' | 'High';
  impact: 'Low' | 'Medium' | 'High';
  mitigation: string;
}

export interface Project {
  id: string;
  name: string;
  region: RegionId;
  country: string;
  latitude: number;
  longitude: number;
  assetType: AssetType;
  status: ProjectStatus;
  currency: 'USD';
  /** USD millions */
  capitalCost: number;
  /** USD millions per year */
  annualOperatingCost: number;
  /** MWh per year (for storage / charging: energy discharged or delivered) */
  annualOutputMWh: number;
  /** USD per MWh */
  energyPricePerMWh: number;
  /** tCO2e per MWh - operational emissions only */
  emissionsFactor: number;
  startYear: number;
  analysisYears: number;
  /** decimal, e.g. 0.08 */
  discountRate: number;
  /** decimal annual opex inflation used in base economics */
  opexInflation: number;
  /** USD per tCO2e used in base economics */
  carbonPrice: number;
  description: string;
  sponsor: string;
  milestones: Milestone[];
  risks: RiskFactor[];
  createdAt: string;
  updatedAt: string;
  /** always true: this registry is synthetic demonstration data */
  isDemo: true;
}

// ---------------------------------------------------------------------------
// Scenarios and financial engine
// ---------------------------------------------------------------------------

export type ScenarioTemplateKey =
  | 'base'
  | 'high-demand'
  | 'capital-cost-pressure'
  | 'accelerated-decarbonization'
  | 'low-energy-prices';

export type VolumeUnit = 'MWh' | 'MMboe' | 'MMbbl';

export interface ScenarioAssumptions {
  /** Calendar year of the initial investment (year 0). */
  startYear: number;
  /** Number of cash-flow years modeled after year 0 (1..40). */
  analysisYears: number;
  /** Decimal, e.g. 0.08 = 8%. */
  discountRate: number;
  /** USD millions at year 0, before capexAdjustment. */
  initialCapex: number;
  /** USD millions per operating year, year 1 real terms. */
  annualOpex: number;
  /** Decimal annual opex inflation. */
  opexInflation: number;
  /** USD per volume unit, flat in real terms. */
  energyPrice: number;
  /** Volume per operating year at start of operations. */
  annualOutput: number;
  /** Decimal annual volume growth applied per operating year. */
  demandGrowth: number;
  /** Decimal annual output degradation applied per operating year. */
  outputDegradation: number;
  /** USD per tCO2e. */
  carbonPrice: number;
  /** tCO2e per volume unit (operational only). */
  emissionsIntensity: number;
  /** Whole years of delay before first revenue (revenue starts in year 1 + delay). */
  constructionDelay: number;
  /** Decimal adjustment applied to initialCapex, e.g. 0.18 = +18%. */
  capexAdjustment: number;
  /** Volume unit; defaults to MWh for the demonstration portfolio. */
  volumeUnit: VolumeUnit;
}

export interface Scenario {
  id: string;
  projectId: string;
  name: string;
  description: string;
  assumptions: ScenarioAssumptions;
  isDemoPreset: boolean;
  templateKey?: ScenarioTemplateKey;
  /** 'portfolio' = synthetic demo asset, 'bp-informed' = hypothetical BP-context option */
  mode: 'portfolio';
  createdAt: string;
  updatedAt: string;
}

export interface ScenarioYear {
  /** 0 = investment year, 1..analysisYears = cash-flow years */
  yearIndex: number;
  calendarYear: number;
  /** 1-based operating year, null during construction / delay years */
  operatingYear: number | null;
  output: number;
  revenue: number;
  opex: number;
  carbonCost: number;
  netCashFlow: number;
  discountedCashFlow: number;
  cumulativeCashFlow: number;
  cumulativeDiscountedCashFlow: number;
  emissions: number;
}

export interface ScenarioResult {
  scenarioId: string;
  years: ScenarioYear[];
  annualCashFlows: number[];
  discountedCashFlows: number[];
  cumulativeCashFlows: number[];
  /** USD millions */
  npv: number;
  /** Sum of discounted operating cash flows, before year-0 investment (USD millions) */
  totalDiscountedCashFlow: number;
  /** Calendar year in which cumulative undiscounted cash flow first turns non-negative, or null */
  paybackYear: number | null;
  /** Number of years from year 0 until payback, or null if not reached */
  paybackPeriodYears: number | null;
  /** Sum of modeled volume over operating years */
  lifetimeOutput: number;
  /** tCO2e over operating years (operational only) */
  lifetimeEmissions: number;
  /** USD per volume unit; null when not meaningful for the asset */
  levelizedCost: number | null;
  /** Adjusted capital requirement at year 0 (USD millions) */
  capitalRequirement: number;
  /** NPV / capitalRequirement; null when capex is zero */
  capitalEfficiency: number | null;
  /** tCO2e per volume unit over lifetime; null when output is zero */
  lifetimeEmissionsIntensity: number | null;
  /** First operating calendar year (null when no operating years inside horizon) */
  firstRevenueYear: number | null;
  calculationVersion: string;
}

export interface UncertaintySummary {
  p10: number;
  p50: number;
  p90: number;
  probabilityNegativeNpv: number;
  iterations: number;
  drivers: string[];
  seed: number;
}

export interface SensitivityRow {
  input: string;
  inputKey: string;
  baseValue: number;
  unit: string;
  low: number;
  high: number;
  /** NPV at -20% / -10% / +10% / +20% */
  npvAtMinus20: number;
  npvAtMinus10: number;
  npvAtPlus10: number;
  npvAtPlus20: number;
  /** high - low; ordering metric */
  swing: number;
  note?: string;
}

export interface StressTestResult {
  id: string;
  name: string;
  description: string;
  npv: number;
  deltaNpv: number;
  paybackYear: number | null;
  lifetimeEmissionsDelta: number;
  levelizedCost: number | null;
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export type DecisionStatus =
  | 'Draft'
  | 'In review'
  | 'Approved for further assessment'
  | 'Changes requested'
  | 'Archived';

export const DECISION_STATUSES: DecisionStatus[] = [
  'Draft',
  'In review',
  'Approved for further assessment',
  'Changes requested',
  'Archived',
];

export type PriorityMode = 'financial' | 'emissions' | 'capital-efficiency' | 'balanced';

export interface PriorityWeights {
  financial: number;
  emissions: number;
  capitalEfficiency: number;
}

export interface ReviewNote {
  id: string;
  author: PersonaId;
  timestamp: string;
  text: string;
}

export interface RecommendationSnapshot {
  preferredScenarioId: string | null;
  text: string;
  priorityMode: PriorityMode;
  generatedAt: string;
  ranking: Array<{ scenarioId: string; name: string; score: number }>;
}

export interface Decision {
  id: string;
  title: string;
  businessQuestion: string;
  projectIds: string[];
  scenarioIds: string[];
  priorityWeights: PriorityWeights;
  priorityMode: PriorityMode;
  recommendation: RecommendationSnapshot;
  status: DecisionStatus;
  reviewNotes: ReviewNote[];
  activityIds: string[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

export type ActivityType =
  | 'project.created'
  | 'project.updated'
  | 'project.duplicated'
  | 'scenario.created'
  | 'scenario.edited'
  | 'scenario.saved'
  | 'scenario.compared'
  | 'scenario.deleted'
  | 'decision.created'
  | 'decision.submitted'
  | 'decision.reviewed'
  | 'decision.approved'
  | 'decision.changes_requested'
  | 'decision.archived'
  | 'decision.note'
  | 'report.generated'
  | 'source.refreshed'
  | 'source.imported'
  | 'workspace.reset';

export type EntityType = 'project' | 'scenario' | 'decision' | 'report' | 'source' | 'workspace';

export interface ActivityEntry {
  id: string;
  type: ActivityType;
  entityType: EntityType;
  entityId: string;
  entityLabel: string;
  persona: PersonaId;
  timestamp: string;
  summary: string;
}

// ---------------------------------------------------------------------------
// Verified public BP records
// ---------------------------------------------------------------------------

export type ProvenanceKind =
  | 'verified-fact'
  | 'public-guidance'
  | 'external-market'
  | 'model-estimate'
  | 'demo-data'
  | 'unknown';

export const PROVENANCE_META: Record<
  ProvenanceKind,
  { label: string; description: string; tone: 'teal' | 'sky' | 'violet' | 'amber' | 'lime' | 'muted'; short: string }
> = {
  'verified-fact': {
    label: 'Verified public fact',
    short: 'PUBLIC FACT',
    description: 'A figure or statement explicitly reported by a public BP source for a stated historical period.',
    tone: 'teal',
  },
  'public-guidance': {
    label: 'Public guidance / target',
    short: 'GUIDANCE',
    description: 'A forward-looking expectation, target or intention published by BP. Not an achieved result.',
    tone: 'sky',
  },
  'external-market': {
    label: 'External market data',
    short: 'EXTERNAL',
    description: 'Information from an independent authorized source. Not a BP forecast or disclosure.',
    tone: 'violet',
  },
  'model-estimate': {
    label: 'Model estimate',
    short: 'MODEL',
    description: 'A calculated result produced by the EDI financial engine from disclosed or user-defined assumptions.',
    tone: 'amber',
  },
  'demo-data': {
    label: 'Demonstration data',
    short: 'DEMO',
    description: 'Synthetic information created for this prototype. Not BP data, not BP assets, not real economics.',
    tone: 'lime',
  },
  unknown: {
    label: 'Unknown / not disclosed',
    short: 'UNKNOWN',
    description: 'Information unavailable from authorized public sources. EDI does not estimate or invent it.',
    tone: 'muted',
  },
};

export type FactType = 'actual' | 'guidance' | 'target' | 'external' | 'estimate' | 'demo';

export type FactValue = number | string | { low: number; high: number } | null;

export interface FactRecord {
  id: string;
  company: 'BP';
  metricId: string;
  metricName: string;
  value: FactValue;
  /** verbatim value string from the source where wording matters (e.g. "approximately USD 7.5 billion") */
  originalValue?: string;
  unit: string;
  currency?: string;
  periodLabel: string;
  periodStart?: string;
  periodEnd?: string;
  asOfDate?: string;
  publishedAt: string;
  retrievedAt: string;
  sourceId: string;
  sourceUrl: string;
  sourcePage?: number;
  sourceTable?: string;
  sourceSection?: string;
  scope?: string;
  segment?: string;
  geography?: string;
  accountingBasis?: string;
  methodology?: string;
  precision?: 'exact' | 'rounded' | 'range' | 'unknown';
  factType: FactType;
  verification: 'verified' | 'needs_review' | 'unverified';
  supersedesId?: string;
  notes?: string;
  /** quoted support text from the source, where available */
  quote?: string;
}

export type SourceStatus = 'snapshot' | 'refreshed' | 'stale' | 'unavailable';

export interface SourceRecord {
  id: string;
  name: string;
  datasetTitle: string;
  owner: string;
  category: 'BP primary' | 'BP additional' | 'External';
  type:
    | 'Annual report'
    | 'Quarterly results'
    | 'Strategy update'
    | 'Guidance'
    | 'Sustainability'
    | 'Press release'
    | 'Market data'
    | 'Regulatory';
  url: string;
  updateFrequency: string;
  accessRequirements: string;
  licenseTerms: string;
  availableMetrics: string[];
  reportingLag: string;
  coverageLimitations: string;
  lastPublication: string;
  lastSuccessfulRefresh: string;
  status: SourceStatus;
  indexedDocuments: number;
  extractedFacts: number;
  hasSnapshot: boolean;
  snapshotNote: string;
}

export interface Passage {
  id: string;
  sourceId: string;
  title: string;
  section: string;
  page?: number;
  period?: string;
  text: string;
  tags: string[];
}

export type PublicAssetStatus =
  | 'Operating'
  | 'Start-up reported'
  | 'Development sanctioned'
  | 'Under development'
  | 'Discovery'
  | 'Divestment completed'
  | 'Divestment pending'
  | 'Under review'
  | 'Unknown';

export type PublicAssetType =
  | 'Gas project'
  | 'Oil project'
  | 'LNG'
  | 'Offshore wind JV'
  | 'Integrated venture'
  | 'Carbon capture & storage'
  | 'Low-carbon power'
  | 'Green hydrogen'
  | 'Refinery'
  | 'Lubricants';

export interface PublicAsset {
  id: string;
  name: string;
  countryOrRegion: string;
  latitude: number;
  longitude: number;
  /** true when coordinates are an approximate regional marker, not a verified site location */
  approximateLocation: boolean;
  assetType: PublicAssetType;
  status: PublicAssetStatus;
  /** status as of the source publication date */
  statusAsOf: string;
  ownership: string;
  operatedBy: string | null;
  interestDisclosed: string;
  summary: string;
  /** always null unless publicly disclosed: EDI never invents financial metrics */
  capexDisclosure: string;
  sourceId: string;
  sourceUrl: string;
  lastVerified: string;
}

export interface MarketIndicator {
  id: string;
  name: string;
  unit: string;
  category: 'Crude' | 'Gas' | 'Refining margin' | 'Electricity' | 'Carbon' | 'Demand';
  sourceId: string;
  frequency: string;
  publicationLag: string;
  /** null = no licensed or permitted live observation available in the offline snapshot */
  value: number | null;
  observedAt: string | null;
  unavailableReason?: string;
  /** BP published plan assumption, kept separate from market spot observations */
  bpPlanPrice?: number;
  bpPlanPriceNote?: string;
  sensitivityPerUnit?: number;
  sensitivityNote?: string;
}

// ---------------------------------------------------------------------------
// BP-informed hypothetical decision lab
// ---------------------------------------------------------------------------

export interface BpLabOption {
  id: string;
  name: string;
  shortName: string;
  description: string;
  /** hypothetical, illustrative assumptions - never BP internal economics */
  assumptions: ScenarioAssumptions;
  contextNotes: string[];
}

export interface BpLabState {
  /** USD millions available for discretionary investment in the hypothetical portfolio */
  budget: number;
  options: BpLabOption[];
  selectedOptionIds: string[];
  priorityWeights: PriorityWeights;
  priorityMode: PriorityMode;
}

// ---------------------------------------------------------------------------
// Strategy alignment (prototype assessment, not a BP criterion)
// ---------------------------------------------------------------------------

export type StrategyDimension =
  | 'cashGeneration'
  | 'capitalDiscipline'
  | 'operationalReliability'
  | 'balanceSheetResilience'
  | 'portfolioSimplification'
  | 'shareholderValue'
  | 'emissionsPerformance';

export const STRATEGY_DIMENSIONS: Array<{ id: StrategyDimension; label: string; description: string }> = [
  { id: 'cashGeneration', label: 'Cash generation', description: 'Modeled NPV and discounted operating cash flow relative to capital employed.' },
  { id: 'capitalDiscipline', label: 'Capital discipline', description: 'Capital efficiency (NPV per dollar invested) and exposure to capex overruns.' },
  { id: 'operationalReliability', label: 'Operational reliability', description: 'Delivery profile of the asset class and modeled sensitivity to construction delay.' },
  { id: 'balanceSheetResilience', label: 'Balance sheet resilience', description: 'Payback speed and modeled downside NPV under energy-price stress.' },
  { id: 'portfolioSimplification', label: 'Portfolio simplification', description: 'Application-defined fit with a simplified integrated oil and gas portfolio.' },
  { id: 'shareholderValue', label: 'Shareholder value', description: 'Modeled return on invested capital (NPV / capital) and value per dollar at risk.' },
  { id: 'emissionsPerformance', label: 'Emissions performance', description: 'Modeled operational emissions intensity per unit of output.' },
];

export type StrategyWeights = Record<StrategyDimension, number>;

export interface StrategyScore {
  dimension: StrategyDimension;
  score: number;
  weight: number;
  rationale: string;
  evidence: string;
}

export interface StrategyAssessment {
  optionId: string;
  optionName: string;
  weightedScore: number;
  scores: StrategyScore[];
}

// ---------------------------------------------------------------------------
// Auto-detected insights
// ---------------------------------------------------------------------------

export interface DetectedInsight {
  id: string;
  rule: string;
  category: 'Financial change' | 'Operational improvement' | 'Operational deterioration' | 'Guidance' | 'Portfolio change' | 'Emissions change' | 'Data freshness' | 'Model';
  title: string;
  trigger: string;
  supportingValues: string[];
  period: string;
  sourceTitle: string;
  sourceId: string;
  sourceUrl: string;
  interpretation: string;
  attribution: string;
  confidence: 'High' | 'Medium' | 'Low';
  confidenceExplanation: string;
  route?: string;
}

// ---------------------------------------------------------------------------
// Assistant
// ---------------------------------------------------------------------------

export interface AssistantEvidence {
  sourceId: string;
  title: string;
  url: string;
  section?: string;
  period?: string;
  quote?: string;
}

export interface AssistantMetric {
  label: string;
  value: string;
  comparison?: string;
}

export interface AssistantAction {
  label: string;
  route: string;
}

export interface AssistantResponse {
  id: string;
  question: string;
  /** factual = grounded in verified public records; modeled = produced by the financial engine; limitation = no supporting evidence */
  answerType: 'factual' | 'modeled' | 'limitation' | 'guidance';
  answer: string;
  reportingPeriod?: string;
  metrics: AssistantMetric[];
  evidence: AssistantEvidence[];
  calculation?: string;
  limitations: string[];
  actions: AssistantAction[];
  followUps: string[];
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export type ReportType =
  | 'executive-brief'
  | 'portfolio-summary'
  | 'project-brief'
  | 'scenario-comparison'
  | 'emissions-assessment'
  | 'decision-review';

export interface ReportConfig {
  type: ReportType;
  projectIds: string[];
  scenarioIds: string[];
  decisionId: string | null;
  horizonYears: number;
  sections: string[];
}

export interface ImportedFactBatch {
  id: string;
  sourceId: string;
  fileName: string;
  importedAt: string;
  importedBy: PersonaId;
  acceptedCount: number;
  conflictCount: number;
  factIds: string[];
}
