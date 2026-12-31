// Deterministic synthetic demonstration workspace. Every value here is fictional.
// A fixed seed makes the demo reproducible; "Reset demo workspace" restores exactly this state.

import type {
  ActivityEntry,
  AssetType,
  Decision,
  Milestone,
  PersonaId,
  PriorityMode,
  Project,
  ProjectStatus,
  RegionId,
  ReviewNote,
  RiskFactor,
  Scenario,
  ScenarioAssumptions,
  ScenarioTemplateKey,
} from '@/types/models';
import { PRIORITY_PRESETS, buildRecommendation } from '@/domain/scoring';
import { runScenario } from '@/domain/finance';

export const SEED_VERSION = 'edi-demo-2026.12.28-v1';
export const SEED_BASELINE_LABEL = 'Seed baseline (v2026.12.28)';

export function isLevelizedCostEligible(assetType: AssetType | string): boolean {
  return assetType === 'Offshore wind' || assetType === 'Onshore wind' || assetType === 'Solar' || assetType === 'Gas generation';
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

interface ProjectSeed {
  id: string;
  name: string;
  region: RegionId;
  country: string;
  latitude: number;
  longitude: number;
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
  description: string;
  sponsor: string;
}

const PROJECT_SEEDS: ProjectSeed[] = [
  { id: 'p01', name: 'Northstar Offshore Wind', region: 'Europe', country: 'United Kingdom', latitude: 56.2, longitude: 2.5, assetType: 'Offshore wind', status: 'Active development', capitalCost: 3850, annualOperatingCost: 95, annualOutputMWh: 4_600_000, energyPricePerMWh: 88, emissionsFactor: 0.008, startYear: 2027, analysisYears: 22, discountRate: 0.08, description: '1.2 GW fixed-bottom offshore wind farm in the UK North Sea with a contracted offtake floor and grid connection at a brownfield landing point. Flagship case for the demonstration workflow.', sponsor: 'L. Marsh' },
  { id: 'p02', name: 'Meridian Solar Park', region: 'Europe', country: 'Spain', latitude: 38.9, longitude: -4.2, assetType: 'Solar', status: 'Operating', capitalCost: 520, annualOperatingCost: 12, annualOutputMWh: 910_000, energyPricePerMWh: 62, emissionsFactor: 0.012, startYear: 2024, analysisYears: 25, discountRate: 0.07, description: '680 MWp utility-scale solar park in central Spain with a 15-year corporate PPA covering 70% of expected output.', sponsor: 'A. Duarte' },
  { id: 'p03', name: 'Horizon Battery Hub', region: 'Europe', country: 'Germany', latitude: 52.1, longitude: 10.5, assetType: 'Battery storage', status: 'Under review', capitalCost: 310, annualOperatingCost: 9, annualOutputMWh: 420_000, energyPricePerMWh: 95, emissionsFactor: 0.01, startYear: 2027, analysisYears: 18, discountRate: 0.08, description: '400 MW / 1.6 GWh four-hour grid-scale battery providing frequency response and day-ahead arbitrage in northern Germany.', sponsor: 'K. Brandt' },
  { id: 'p04', name: 'Baltic Energy Link', region: 'Europe', country: 'Lithuania / Poland', latitude: 55.3, longitude: 21.0, assetType: 'Energy infrastructure', status: 'Active development', capitalCost: 640, annualOperatingCost: 14, annualOutputMWh: 2_800_000, energyPricePerMWh: 34, emissionsFactor: 0.015, startYear: 2028, analysisYears: 30, discountRate: 0.075, description: 'Regulated high-voltage interconnector enabling Baltic offshore wind export. Modelled as tariff revenue per MWh transmitted.', sponsor: 'R. Kazlauskas' },
  { id: 'p05', name: 'Atlas Flex Storage', region: 'North America', country: 'United States', latitude: 30.3, longitude: -97.7, assetType: 'Battery storage', status: 'Operating', capitalCost: 275, annualOperatingCost: 8, annualOutputMWh: 510_000, energyPricePerMWh: 78, emissionsFactor: 0.01, startYear: 2025, analysisYears: 15, discountRate: 0.085, description: '350 MW storage portfolio in ERCOT providing ancillary services and shifting surplus midday solar into evening peaks.', sponsor: 'D. Okafor' },
  { id: 'p06', name: 'Pacific Grid Reserve', region: 'North America', country: 'United States', latitude: 36.7, longitude: -119.8, assetType: 'Battery storage', status: 'Proposal', capitalCost: 460, annualOperatingCost: 12, annualOutputMWh: 780_000, energyPricePerMWh: 92, emissionsFactor: 0.01, startYear: 2028, analysisYears: 18, discountRate: 0.085, description: 'Early-stage 600 MW storage proposal in central California awaiting a long-term resource adequacy contract.', sponsor: 'M. Reyes' },
  { id: 'p07', name: 'Sunridge Solar Cluster', region: 'North America', country: 'United States', latitude: 33.4, longitude: -112.1, assetType: 'Solar', status: 'Active development', capitalCost: 880, annualOperatingCost: 19, annualOutputMWh: 1_950_000, energyPricePerMWh: 56, emissionsFactor: 0.013, startYear: 2027, analysisYears: 25, discountRate: 0.075, description: 'Three co-located solar sites in Arizona totalling 1.1 GWdc with a 10-year utility offtake agreement.', sponsor: 'J. Whitfield' },
  { id: 'p08', name: 'Evergreen Charging Network', region: 'North America', country: 'Canada', latitude: 49.3, longitude: -123.1, assetType: 'Charging infrastructure', status: 'Active development', capitalCost: 340, annualOperatingCost: 22, annualOutputMWh: 310_000, energyPricePerMWh: 165, emissionsFactor: 0.045, startYear: 2026, analysisYears: 15, discountRate: 0.09, description: 'Fast-charging corridor across British Columbia and Alberta. Revenue modelled as service margin per MWh delivered; LCOE not applicable.', sponsor: 'S. Tremblay' },
  { id: 'p09', name: 'Gulf Horizon Gas Plant', region: 'North America', country: 'United States', latitude: 29.9, longitude: -90.1, assetType: 'Gas generation', status: 'Under review', capitalCost: 1250, annualOperatingCost: 78, annualOutputMWh: 5_800_000, energyPricePerMWh: 64, emissionsFactor: 0.37, startYear: 2028, analysisYears: 30, discountRate: 0.08, description: '1.1 GW combined-cycle gas plant in Louisiana with carbon capture readiness. High modeled emissions intensity makes it the reference case for carbon-price sensitivity.', sponsor: 'T. Boudreaux' },
  { id: 'p10', name: 'Cascade Onshore Wind', region: 'North America', country: 'United States', latitude: 37.2, longitude: -100.5, assetType: 'Onshore wind', status: 'Operating', capitalCost: 610, annualOperatingCost: 15, annualOutputMWh: 1_720_000, energyPricePerMWh: 52, emissionsFactor: 0.006, startYear: 2023, analysisYears: 25, discountRate: 0.075, description: '720 MW onshore wind cluster across the southern Great Plains with existing transmission headroom.', sponsor: 'H. Lindqvist' },
  { id: 'p11', name: 'Coral Sea Onshore Wind', region: 'Asia Pacific', country: 'Australia', latitude: -20.3, longitude: 146.8, assetType: 'Onshore wind', status: 'Active development', capitalCost: 720, annualOperatingCost: 17, annualOutputMWh: 1_850_000, energyPricePerMWh: 74, emissionsFactor: 0.006, startYear: 2027, analysisYears: 25, discountRate: 0.075, description: '800 MW wind farm in Queensland targeting renewable energy zone connections and green hydrogen offtake optionality.', sponsor: 'E. Hargreaves' },
  { id: 'p12', name: 'Sunda Strait Solar', region: 'Asia Pacific', country: 'Indonesia', latitude: -5.9, longitude: 105.8, assetType: 'Solar', status: 'Proposal', capitalCost: 410, annualOperatingCost: 11, annualOutputMWh: 760_000, energyPricePerMWh: 68, emissionsFactor: 0.014, startYear: 2028, analysisYears: 25, discountRate: 0.085, description: 'Floating and ground-mounted solar proposal in Sumatra with an early-stage offtake framework.', sponsor: 'P. Wijaya' },
  { id: 'p13', name: 'Kanto Battery Cluster', region: 'Asia Pacific', country: 'Japan', latitude: 35.6, longitude: 140.1, assetType: 'Battery storage', status: 'Active development', capitalCost: 390, annualOperatingCost: 10, annualOutputMWh: 390_000, energyPricePerMWh: 118, emissionsFactor: 0.011, startYear: 2027, analysisYears: 17, discountRate: 0.07, description: 'Grid-scale storage cluster near Tokyo Bay participating in capacity and balancing markets.', sponsor: 'Y. Tanaka' },
  { id: 'p14', name: 'Mekong Power Corridor', region: 'Asia Pacific', country: 'Vietnam', latitude: 10.8, longitude: 106.7, assetType: 'Energy infrastructure', status: 'Proposal', capitalCost: 980, annualOperatingCost: 21, annualOutputMWh: 3_600_000, energyPricePerMWh: 41, emissionsFactor: 0.02, startYear: 2029, analysisYears: 28, discountRate: 0.09, description: 'Proposed transmission corridor linking southern industrial demand centres with renewable generation zones. Tariff-based revenue model.', sponsor: 'N. Van Minh' },
  { id: 'p15', name: 'Al Noor Solar Gigapark', region: 'Middle East', country: 'Saudi Arabia', latitude: 24.7, longitude: 46.7, assetType: 'Solar', status: 'Active development', capitalCost: 1350, annualOperatingCost: 24, annualOutputMWh: 3_900_000, energyPricePerMWh: 38, emissionsFactor: 0.013, startYear: 2027, analysisYears: 25, discountRate: 0.075, description: '2.6 GW solar park with single-axis tracking under a 25-year government offtake framework.', sponsor: 'F. Al-Harbi' },
  { id: 'p16', name: 'Dhow Offshore Wind', region: 'Middle East', country: 'United Arab Emirates', latitude: 25.2, longitude: 54.4, assetType: 'Offshore wind', status: 'Proposal', capitalCost: 1600, annualOperatingCost: 41, annualOutputMWh: 1_650_000, energyPricePerMWh: 82, emissionsFactor: 0.008, startYear: 2029, analysisYears: 22, discountRate: 0.08, description: 'Early-stage floating offshore wind concept designed to serve coastal industrial demand and green hydrogen production.', sponsor: 'A. Al-Mansoori' },
  { id: 'p17', name: 'Riyadh Grid Storage', region: 'Middle East', country: 'Saudi Arabia', latitude: 21.5, longitude: 39.2, assetType: 'Battery storage', status: 'Under review', capitalCost: 520, annualOperatingCost: 12, annualOutputMWh: 880_000, energyPricePerMWh: 88, emissionsFactor: 0.01, startYear: 2028, analysisYears: 16, discountRate: 0.08, description: 'Large-format storage supporting evening peak demand and renewable integration in the western grid region.', sponsor: 'S. Al-Qahtani' },
  { id: 'p18', name: 'Gulf Peaker Gas Plant', region: 'Middle East', country: 'Qatar', latitude: 25.3, longitude: 51.5, assetType: 'Gas generation', status: 'Operating', capitalCost: 890, annualOperatingCost: 52, annualOutputMWh: 4_300_000, energyPricePerMWh: 47, emissionsFactor: 0.39, startYear: 2022, analysisYears: 25, discountRate: 0.08, description: 'Open-cycle gas peaking capacity operating since 2022. Exposure to carbon prices is partially offset by low fuel costs.', sponsor: 'R. Al-Thani' },
  { id: 'p19', name: 'Andes Onshore Wind', region: 'South America', country: 'Chile', latitude: -33.4, longitude: -70.6, assetType: 'Onshore wind', status: 'Active development', capitalCost: 690, annualOperatingCost: 16, annualOutputMWh: 1_780_000, energyPricePerMWh: 63, emissionsFactor: 0.006, startYear: 2027, analysisYears: 25, discountRate: 0.085, description: '760 MW onshore wind farm in central Chile with a copper-mining corporate PPA as anchor offtaker.', sponsor: 'C. Fuentes' },
  { id: 'p20', name: 'Vale Solar Belt', region: 'South America', country: 'Brazil', latitude: -9.6, longitude: -40.8, assetType: 'Solar', status: 'Operating', capitalCost: 610, annualOperatingCost: 14, annualOutputMWh: 1_480_000, energyPricePerMWh: 54, emissionsFactor: 0.012, startYear: 2024, analysisYears: 25, discountRate: 0.09, description: 'Distributed cluster of solar parks in north-east Brazil selling under bilateral PPAs.', sponsor: 'L. Carvalho' },
  { id: 'p21', name: 'Plata Transmission Link', region: 'South America', country: 'Argentina', latitude: -34.6, longitude: -58.4, assetType: 'Energy infrastructure', status: 'Proposal', capitalCost: 1150, annualOperatingCost: 25, annualOutputMWh: 4_200_000, energyPricePerMWh: 36, emissionsFactor: 0.018, startYear: 2029, analysisYears: 30, discountRate: 0.1, description: 'Early-stage transmission link connecting Patagonian wind resources to the Buenos Aires load centre. Tariff-based revenue model.', sponsor: 'M. Herrera' },
  { id: 'p22', name: 'Sahel Solar Corridor', region: 'Africa', country: 'Morocco', latitude: 31.8, longitude: -6.9, assetType: 'Solar', status: 'Active development', capitalCost: 760, annualOperatingCost: 17, annualOutputMWh: 1_820_000, energyPricePerMWh: 52, emissionsFactor: 0.013, startYear: 2027, analysisYears: 25, discountRate: 0.09, description: '1.3 GW solar corridor with high-voltage export optionality to European markets.', sponsor: 'N. Benali' },
  { id: 'p23', name: 'Rift Valley Wind', region: 'Africa', country: 'Kenya', latitude: 1.3, longitude: 36.8, assetType: 'Onshore wind', status: 'Under review', capitalCost: 540, annualOperatingCost: 13, annualOutputMWh: 1_360_000, energyPricePerMWh: 58, emissionsFactor: 0.006, startYear: 2028, analysisYears: 25, discountRate: 0.09, description: '600 MW onshore wind project awaiting power purchase agreement confirmation.', sponsor: 'W. Kamau' },
  { id: 'p24', name: 'Cape Charging Network', region: 'Africa', country: 'South Africa', latitude: -33.9, longitude: 18.4, assetType: 'Charging infrastructure', status: 'Proposal', capitalCost: 190, annualOperatingCost: 13, annualOutputMWh: 170_000, energyPricePerMWh: 158, emissionsFactor: 0.06, startYear: 2027, analysisYears: 15, discountRate: 0.1, description: 'Proposed fast-charging network across Western Cape freight corridors. Revenue modelled as service margin per MWh delivered.', sponsor: 'T. Nkosi' },
  { id: 'p25', name: 'Lagos Flexible Gas', region: 'Africa', country: 'Nigeria', latitude: 6.5, longitude: 3.4, assetType: 'Gas generation', status: 'Operating', capitalCost: 720, annualOperatingCost: 44, annualOutputMWh: 3_050_000, energyPricePerMWh: 61, emissionsFactor: 0.36, startYear: 2023, analysisYears: 22, discountRate: 0.095, description: 'Operating gas-fired capacity providing firm supply to industrial customers in Lagos.', sponsor: 'O. Adeyemi' },
];

const RISK_LIBRARY: Record<AssetType, RiskFactor[]> = {
  'Offshore wind': [
    { label: 'Supply chain and installation vessel availability', likelihood: 'Medium', impact: 'High', mitigation: 'Frame agreements and phased installation campaign' },
    { label: 'Seabed conditions and consenting delays', likelihood: 'Medium', impact: 'High', mitigation: 'Early geotechnical survey and consenting buffer in schedule' },
    { label: 'Power price cannibalization in high-wind hours', likelihood: 'Medium', impact: 'Medium', mitigation: 'Route-to-market strategy and partial hedge' },
  ],
  'Onshore wind': [
    { label: 'Planning and grid connection delays', likelihood: 'Medium', impact: 'Medium', mitigation: 'Early grid studies and community engagement' },
    { label: 'Wind resource variability', likelihood: 'Medium', impact: 'Medium', mitigation: 'Independent yield assessment with P90 downside case' },
  ],
  Solar: [
    { label: 'Module price and trade-tariff exposure', likelihood: 'Medium', impact: 'Medium', mitigation: 'Multi-vendor frame agreements and fixed-price EPC' },
    { label: 'Curtailment in high-penetration grids', likelihood: 'Medium', impact: 'Medium', mitigation: 'Storage co-location optionality and grid study' },
  ],
  'Battery storage': [
    { label: 'Arbitrage spread compression', likelihood: 'High', impact: 'High', mitigation: 'Stacked ancillary service revenue and tolling agreements' },
    { label: 'Degradation and augmentation costs', likelihood: 'Medium', impact: 'Medium', mitigation: 'Warranty terms with capacity retention guarantees' },
    { label: 'Grid connection queue delays', likelihood: 'Medium', impact: 'High', mitigation: 'Queue position secured with transmission operator' },
  ],
  'Gas generation': [
    { label: 'Carbon price and emissions regulation', likelihood: 'High', impact: 'High', mitigation: 'Carbon capture readiness and hedging strategy' },
    { label: 'Fuel price and spark-spread volatility', likelihood: 'High', impact: 'High', mitigation: 'Fuel supply contract with index-linked pricing' },
    { label: 'Asset stranding risk', likelihood: 'Medium', impact: 'High', mitigation: 'Flexible dispatch profile and shorter capital recovery target' },
  ],
  'Energy infrastructure': [
    { label: 'Regulatory tariff review', likelihood: 'Medium', impact: 'Medium', mitigation: 'Regulated asset base with agreed return framework' },
    { label: 'Permitting and route approval', likelihood: 'Medium', impact: 'High', mitigation: 'Early route consultation and phased permits' },
  ],
  'Charging infrastructure': [
    { label: 'Utilization ramp slower than forecast', likelihood: 'High', impact: 'High', mitigation: 'Anchor fleet contracts and phased site rollout' },
    { label: 'Grid capacity and connection costs', likelihood: 'Medium', impact: 'Medium', mitigation: 'Site-level load studies and on-site buffering' },
    { label: 'Technology and competitive churn', likelihood: 'Medium', impact: 'Medium', mitigation: 'Open-standard hardware and modular upgrades' },
  ],
};

function iso(d: string): string {
  return new Date(d).toISOString();
}

function buildMilestones(p: ProjectSeed, idx: number): Milestone[] {
  const y = p.startYear;
  const id = (n: number) => `${p.id}-m${n}`;
  if (p.status === 'Operating') {
    return [
      { id: id(1), label: 'Final investment decision', dueDate: `${y - 3}-09-30`, status: 'complete' },
      { id: id(2), label: 'Construction complete', dueDate: `${y - 1}-12-15`, status: 'complete' },
      { id: id(3), label: 'Commercial operations date', dueDate: `${y}-03-31`, status: 'complete' },
      { id: id(4), label: 'First annual performance review', dueDate: `${y + 1}-06-30`, status: 'on-track' },
    ];
  }
  if (p.status === 'Active development') {
    return [
      { id: id(1), label: 'Permits and grid connection secured', dueDate: `${y - 1}-10-31`, status: 'complete' },
      { id: id(2), label: 'Final investment decision', dueDate: `${y}-06-30`, status: idx % 5 === 1 ? 'at-risk' : 'on-track' },
      { id: id(3), label: 'Construction start', dueDate: `${y}-09-30`, status: 'pending' },
      { id: id(4), label: 'First modeled revenue year', dueDate: `${y + 1}-12-31`, status: 'pending' },
    ];
  }
  if (p.status === 'Under review') {
    return [
      { id: id(1), label: 'Feasibility study complete', dueDate: `${y - 1}-08-31`, status: 'complete' },
      { id: id(2), label: 'Investment committee review', dueDate: `${y}-02-28`, status: idx % 6 === 3 ? 'at-risk' : 'on-track' },
      { id: id(3), label: 'Final investment decision', dueDate: `${y}-06-30`, status: 'pending' },
      { id: id(4), label: 'First modeled revenue year', dueDate: `${y + 1}-12-31`, status: 'pending' },
    ];
  }
  return [
    { id: id(1), label: 'Concept study complete', dueDate: `${y - 1}-05-31`, status: 'complete' },
    { id: id(2), label: 'Partnership and offtake structuring', dueDate: `${y}-04-30`, status: 'pending' },
    { id: id(3), label: 'Sanction gate', dueDate: `${y}-10-31`, status: 'pending' },
    { id: id(4), label: 'First modeled revenue year', dueDate: `${y + 1}-12-31`, status: 'pending' },
  ];
}

export function riskLibraryFor(assetType: AssetType): RiskFactor[] {
  return RISK_LIBRARY[assetType].map((r) => ({ ...r }));
}

export function buildMilestonesForNewProject(p: Pick<Project, 'id' | 'status' | 'startYear'>, idx = 0): Milestone[] {
  return buildMilestones(p as ProjectSeed, idx);
}

export function buildProjects(): Project[] {
  return PROJECT_SEEDS.map((s, idx) => {
    const created = new Date(Date.UTC(2024, (idx * 3) % 12, 10 + (idx % 15), 9, 0, 0)).toISOString();
    const updated = new Date(Date.UTC(2026, 10 + (idx % 2), 2 + ((idx * 5) % 24), 10 + (idx % 8), 15, 0)).toISOString();
    return {
      id: s.id,
      name: s.name,
      region: s.region,
      country: s.country,
      latitude: s.latitude,
      longitude: s.longitude,
      assetType: s.assetType,
      status: s.status,
      currency: 'USD',
      capitalCost: s.capitalCost,
      annualOperatingCost: s.annualOperatingCost,
      annualOutputMWh: s.annualOutputMWh,
      energyPricePerMWh: s.energyPricePerMWh,
      emissionsFactor: s.emissionsFactor,
      startYear: s.startYear,
      analysisYears: s.analysisYears,
      discountRate: s.discountRate,
      opexInflation: 0.02,
      carbonPrice: s.assetType === 'Gas generation' ? 65 : 45,
      description: s.description,
      sponsor: s.sponsor,
      milestones: buildMilestones(s, idx),
      risks: RISK_LIBRARY[s.assetType].map((r) => ({ ...r })),
      createdAt: created,
      updatedAt: updated,
      isDemo: true,
    };
  });
}

// ---------------------------------------------------------------------------
// Scenario templates
// ---------------------------------------------------------------------------

const GROWTH_AND_DEGRADATION: Record<AssetType, { growth: number; degradation: number }> = {
  'Offshore wind': { growth: 0.015, degradation: 0.005 },
  'Onshore wind': { growth: 0.014, degradation: 0.004 },
  Solar: { growth: 0.018, degradation: 0.005 },
  'Battery storage': { growth: 0.025, degradation: 0.02 },
  'Gas generation': { growth: 0.006, degradation: 0.003 },
  'Energy infrastructure': { growth: 0.012, degradation: 0.002 },
  'Charging infrastructure': { growth: 0.045, degradation: 0.0 },
};

export const TEMPLATE_META: Record<ScenarioTemplateKey, { name: string; tagline: string }> = {
  base: { name: 'Base Case', tagline: 'Sponsor assumptions as submitted' },
  'high-demand': { name: 'High Demand', tagline: 'Stronger demand growth, higher prices, modest capex uplift' },
  'capital-cost-pressure': { name: 'Capital Cost Pressure', tagline: 'Capex overrun, higher discount rate, one-year delay' },
  'accelerated-decarbonization': { name: 'Accelerated Decarbonization', tagline: 'High carbon price, stronger electrification demand, softer power prices' },
  'low-energy-prices': { name: 'Low Energy Prices', tagline: 'Energy price down 28%, weaker volume growth' },
};

export function baseAssumptionsForProject(p: Project): ScenarioAssumptions {
  const g = GROWTH_AND_DEGRADATION[p.assetType];
  return {
    startYear: p.startYear,
    analysisYears: p.analysisYears,
    discountRate: p.discountRate,
    initialCapex: p.capitalCost,
    annualOpex: p.annualOperatingCost,
    opexInflation: p.opexInflation,
    energyPrice: p.energyPricePerMWh,
    annualOutput: p.annualOutputMWh,
    demandGrowth: g.growth,
    outputDegradation: g.degradation,
    carbonPrice: p.carbonPrice,
    emissionsIntensity: p.emissionsFactor,
    constructionDelay: 0,
    capexAdjustment: 0,
    volumeUnit: 'MWh',
  };
}

export interface TemplateResult {
  name: string;
  description: string;
  assumptions: ScenarioAssumptions;
}

export function assumptionsFromTemplate(p: Project, key: ScenarioTemplateKey): TemplateResult {
  const base = baseAssumptionsForProject(p);
  const meta = TEMPLATE_META[key];
  switch (key) {
    case 'base':
      return { name: meta.name, description: `${meta.tagline}. Uses the project's submitted capital cost, operating cost, output, price and emissions factor.`, assumptions: base };
    case 'high-demand':
      return {
        name: meta.name,
        description: `${meta.tagline}. Demand growth +2.0 percentage points, energy price +12%, capital cost adjustment +5% reflecting supply-chain tightness.`,
        assumptions: { ...base, demandGrowth: base.demandGrowth + 0.02, energyPrice: base.energyPrice * 1.12, capexAdjustment: 0.05 },
      };
    case 'capital-cost-pressure':
      return {
        name: meta.name,
        description: `${meta.tagline}. Capital cost adjustment +18%, discount rate +0.5 percentage points, construction delay +1 year, operating cost +6%.`,
        assumptions: { ...base, capexAdjustment: 0.18, discountRate: base.discountRate + 0.005, constructionDelay: base.constructionDelay + 1, annualOpex: base.annualOpex * 1.06 },
      };
    case 'accelerated-decarbonization':
      return {
        name: meta.name,
        description: `${meta.tagline}. Carbon price USD 120/tCO2e, demand growth +1.2 percentage points, energy price −6%.`,
        assumptions: { ...base, carbonPrice: 120, demandGrowth: base.demandGrowth + 0.012, energyPrice: base.energyPrice * 0.94 },
      };
    case 'low-energy-prices':
      return {
        name: meta.name,
        description: `${meta.tagline}. Energy price −28% for the full horizon, demand growth −0.6 percentage points (floored at zero).`,
        assumptions: { ...base, energyPrice: base.energyPrice * 0.72, demandGrowth: Math.max(0, base.demandGrowth - 0.006) },
      };
  }
}

interface ScenarioSeed {
  id: string;
  projectId: string;
  templateKey: ScenarioTemplateKey;
  createdAt: string;
  updatedAt: string;
}

const SCENARIO_SEEDS: ScenarioSeed[] = [
  { id: 's01', projectId: 'p01', templateKey: 'base', createdAt: '2026-09-12T09:00:00Z', updatedAt: '2026-12-19T15:20:00Z' },
  { id: 's02', projectId: 'p01', templateKey: 'high-demand', createdAt: '2026-09-12T09:30:00Z', updatedAt: '2026-12-19T15:25:00Z' },
  { id: 's03', projectId: 'p01', templateKey: 'capital-cost-pressure', createdAt: '2026-09-12T10:00:00Z', updatedAt: '2026-12-19T15:30:00Z' },
  { id: 's04', projectId: 'p01', templateKey: 'accelerated-decarbonization', createdAt: '2026-09-14T11:00:00Z', updatedAt: '2026-12-19T15:35:00Z' },
  { id: 's05', projectId: 'p01', templateKey: 'low-energy-prices', createdAt: '2026-09-14T11:20:00Z', updatedAt: '2026-12-19T15:40:00Z' },
  { id: 's06', projectId: 'p02', templateKey: 'base', createdAt: '2026-10-02T09:00:00Z', updatedAt: '2026-12-16T10:10:00Z' },
  { id: 's07', projectId: 'p02', templateKey: 'high-demand', createdAt: '2026-10-02T09:20:00Z', updatedAt: '2026-12-16T10:12:00Z' },
  { id: 's08', projectId: 'p02', templateKey: 'low-energy-prices', createdAt: '2026-10-02T09:40:00Z', updatedAt: '2026-12-16T10:15:00Z' },
  { id: 's09', projectId: 'p03', templateKey: 'base', createdAt: '2026-10-20T13:00:00Z', updatedAt: '2026-12-22T16:40:00Z' },
  { id: 's10', projectId: 'p03', templateKey: 'capital-cost-pressure', createdAt: '2026-10-20T13:30:00Z', updatedAt: '2026-12-22T16:45:00Z' },
  { id: 's11', projectId: 'p04', templateKey: 'base', createdAt: '2026-11-04T10:00:00Z', updatedAt: '2026-12-23T13:05:00Z' },
  { id: 's12', projectId: 'p04', templateKey: 'accelerated-decarbonization', createdAt: '2026-11-04T10:30:00Z', updatedAt: '2026-12-23T13:10:00Z' },
  { id: 's13', projectId: 'p09', templateKey: 'base', createdAt: '2026-11-18T08:45:00Z', updatedAt: '2026-12-21T17:30:00Z' },
  { id: 's14', projectId: 'p09', templateKey: 'accelerated-decarbonization', createdAt: '2026-11-18T09:10:00Z', updatedAt: '2026-12-21T17:35:00Z' },
];

export function buildScenarios(projects: Project[]): Scenario[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  return SCENARIO_SEEDS.map((s) => {
    const project = byId.get(s.projectId)!;
    const tpl = assumptionsFromTemplate(project, s.templateKey);
    const scenario: Scenario = {
      id: s.id,
      projectId: s.projectId,
      name: tpl.name,
      description: tpl.description,
      assumptions: tpl.assumptions,
      isDemoPreset: true,
      templateKey: s.templateKey,
      mode: 'portfolio',
      createdAt: iso(s.createdAt),
      updatedAt: iso(s.updatedAt),
    };
    return scenario;
  });
}

/** Canonical base economics for a project, used for portfolio aggregation. */
export function projectBaseResult(p: Project) {
  return runScenario(`base-${p.id}`, baseAssumptionsForProject(p), { levelizedCostEligible: isLevelizedCostEligible(p.assetType) });
}

export function resultForScenario(scenario: Scenario, projects: Project[]) {
  const project = projects.find((p) => p.id === scenario.projectId);
  return runScenario(scenario.id, scenario.assumptions, { levelizedCostEligible: isLevelizedCostEligible(project?.assetType ?? 'Solar') });
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

interface DecisionSeed {
  id: string;
  title: string;
  businessQuestion: string;
  projectIds: string[];
  scenarioIds: string[];
  priorityMode: PriorityMode;
  status: Decision['status'];
  notes: Array<{ author: PersonaId; timestamp: string; text: string }>;
  createdAt: string;
  updatedAt: string;
  activityIds: string[];
}

const DECISION_SEEDS: DecisionSeed[] = [
  {
    id: 'd01',
    title: 'Sanction Northstar Offshore Wind through final investment decision',
    businessQuestion:
      'Should Northstar Offshore Wind proceed to final investment decision given its modeled returns, emissions profile and sensitivity to capital cost pressure?',
    projectIds: ['p01'],
    scenarioIds: ['s01', 's02', 's03'],
    priorityMode: 'financial',
    status: 'In review',
    notes: [
      { author: 'analyst', timestamp: '2026-12-19T16:05:00Z', text: 'Refreshed the capital cost pressure case with the latest turbine supply indications (+18% capex adjustment, one-year delay). Scenario spread is material and should be discussed at the review session.' },
      { author: 'project-manager', timestamp: '2026-12-22T09:40:00Z', text: 'Grid connection agreement is signed; final investment decision milestone is on track for 30 June 2027. Consent buffer of two months remains unallocated.' },
    ],
    createdAt: '2026-12-19T15:50:00Z',
    updatedAt: '2026-12-22T09:40:00Z',
    activityIds: ['a06', 'a07'],
  },
  {
    id: 'd02',
    title: 'Approve phase-two capacity at Meridian Solar Park',
    businessQuestion:
      'Does a phase-two expansion at Meridian Solar Park remain value-accretive under low energy prices, and how should the committee weight emissions relative to NPV?',
    projectIds: ['p02'],
    scenarioIds: ['s06', 's07', 's08'],
    priorityMode: 'balanced',
    status: 'Draft',
    notes: [],
    createdAt: '2026-12-16T10:30:00Z',
    updatedAt: '2026-12-16T10:30:00Z',
    activityIds: ['a08'],
  },
  {
    id: 'd03',
    title: 'Approve co-located battery expansion at Horizon Battery Hub',
    businessQuestion:
      'Should the Horizon Battery Hub expansion proceed now that capital costs have increased, or wait for revised supplier quotes?',
    projectIds: ['p03'],
    scenarioIds: ['s09', 's10'],
    priorityMode: 'capital-efficiency',
    status: 'Changes requested',
    notes: [
      { author: 'project-manager', timestamp: '2026-12-22T16:45:00Z', text: 'Submitted the base and capex pressure scenarios for review.' },
      { author: 'executive', timestamp: '2026-12-23T11:15:00Z', text: 'Requested revised supplier quotes before this can proceed. The capital cost pressure case materially erodes the capital efficiency case.' },
    ],
    createdAt: '2026-12-22T16:40:00Z',
    updatedAt: '2026-12-23T11:15:00Z',
    activityIds: ['a09', 'a10'],
  },
  {
    id: 'd04',
    title: 'Grid interconnection investment for Baltic Energy Link',
    businessQuestion:
      'Should the Baltic Energy Link interconnection proceed to the next assessment stage to enable Baltic offshore wind export?',
    projectIds: ['p04'],
    scenarioIds: ['s11', 's12'],
    priorityMode: 'financial',
    status: 'Approved for further assessment',
    notes: [
      { author: 'analyst', timestamp: '2026-12-23T13:15:00Z', text: 'Submitted base case and accelerated decarbonization scenarios. Tariff revenue is stable and the project is emission-light relative to generation alternatives.' },
      { author: 'executive', timestamp: '2026-12-24T09:20:00Z', text: 'Approved for further assessment only. This is not a financial commitment; next step is an interconnection agreement study.' },
    ],
    createdAt: '2026-12-23T13:00:00Z',
    updatedAt: '2026-12-24T09:20:00Z',
    activityIds: ['a11', 'a12'],
  },
  {
    id: 'd05',
    title: 'Gulf Horizon Gas Plant — carbon price exposure review',
    businessQuestion:
      'What level of carbon price erodes the modeled value of the Gulf Horizon Gas Plant, and should the proposal be paused ahead of the next regulatory review?',
    projectIds: ['p09'],
    scenarioIds: ['s13', 's14'],
    priorityMode: 'emissions',
    status: 'Archived',
    notes: [
      { author: 'analyst', timestamp: '2026-12-21T17:40:00Z', text: 'Accelerated decarbonization scenario shows a large emissions cost and lower NPV. Archived pending a sector regulatory update.' },
    ],
    createdAt: '2026-12-21T17:30:00Z',
    updatedAt: '2026-12-27T10:05:00Z',
    activityIds: ['a13'],
  },
];

export function buildDecisions(projects: Project[], scenarios: Scenario[], activities: ActivityEntry[]): Decision[] {
  return DECISION_SEEDS.map((d) => {
    const items = d.scenarioIds
      .map((sid) => scenarios.find((s) => s.id === sid))
      .filter((s): s is Scenario => Boolean(s))
      .map((s) => ({ scenarioId: s.id, name: s.name, result: resultForScenario(s, projects) }));
    const preset = PRIORITY_PRESETS[d.priorityMode];
    const rec = buildRecommendation(items, preset.weights, d.priorityMode, iso(d.updatedAt), 'No scenarios linked.');
    const reviewNotes: ReviewNote[] = d.notes.map((n, i) => ({ id: `${d.id}-n${i + 1}`, author: n.author, timestamp: iso(n.timestamp), text: n.text }));
    const act: ActivityEntry[] = [];
    reviewNotes.forEach((n, i) => {
      act.push({
        id: `${d.id}-act-note-${i + 1}`,
        type: i === 0 && n.author === 'analyst' ? 'decision.submitted' : 'decision.reviewed',
        entityType: 'decision',
        entityId: d.id,
        entityLabel: d.title,
        persona: n.author,
        timestamp: n.timestamp,
        summary: i === 0 && n.author === 'analyst' ? `${d.id.toUpperCase()} submitted for review: ${n.text}` : `${d.id.toUpperCase()} reviewed: ${n.text}`,
      });
    });
    if (d.status === 'Changes requested') {
      act.push({ id: `${d.id}-act-changes`, type: 'decision.changes_requested', entityType: 'decision', entityId: d.id, entityLabel: d.title, persona: 'executive', timestamp: iso(d.updatedAt), summary: `${d.id.toUpperCase()} changes requested: ${d.notes[d.notes.length - 1].text}` });
    }
    if (d.status === 'Approved for further assessment') {
      act.push({ id: `${d.id}-act-approved`, type: 'decision.approved', entityType: 'decision', entityId: d.id, entityLabel: d.title, persona: 'executive', timestamp: iso(d.updatedAt), summary: `${d.id.toUpperCase()} approved for further assessment: ${d.notes[d.notes.length - 1].text}` });
    }
    if (d.status === 'Archived') {
      act.push({ id: `${d.id}-act-archived`, type: 'decision.archived', entityType: 'decision', entityId: d.id, entityLabel: d.title, persona: 'executive', timestamp: iso(d.updatedAt), summary: `${d.id.toUpperCase()} archived pending a sector regulatory update.` });
    }
    const allIds = Array.from(new Set([...d.activityIds, ...act.map((a) => a.id)])).filter((aid) => activities.some((a) => a.id === aid) || act.some((a) => a.id === aid));
    return {
      id: d.id,
      title: d.title,
      businessQuestion: d.businessQuestion,
      projectIds: d.projectIds,
      scenarioIds: d.scenarioIds,
      priorityWeights: { ...preset.weights },
      priorityMode: d.priorityMode,
      recommendation: rec.snapshot,
      status: d.status,
      reviewNotes,
      activityIds: allIds,
      createdAt: iso(d.createdAt),
      updatedAt: iso(d.updatedAt),
    };
  });
}

// ---------------------------------------------------------------------------
// Activity feed (deterministic historic seed)
// ---------------------------------------------------------------------------

interface ActivitySeed {
  id: string;
  type: ActivityEntry['type'];
  entityType: ActivityEntry['entityType'];
  entityId: string;
  entityLabel: string;
  persona: PersonaId;
  timestamp: string;
  summary: string;
}

const ACTIVITY_SEEDS: ActivitySeed[] = [
  { id: 'a01', type: 'project.updated', entityType: 'project', entityId: 'p01', entityLabel: 'Northstar Offshore Wind', persona: 'project-manager', timestamp: '2026-12-09T10:15:00Z', summary: 'Updated Northstar Offshore Wind FID milestone evidence; grid connection agreement marked complete.' },
  { id: 'a02', type: 'scenario.created', entityType: 'scenario', entityId: 's04', entityLabel: 'Northstar Offshore Wind · Accelerated Decarbonization', persona: 'analyst', timestamp: '2026-12-10T14:20:00Z', summary: 'Created Accelerated Decarbonization scenario for Northstar Offshore Wind.' },
  { id: 'a03', type: 'scenario.compared', entityType: 'scenario', entityId: 's01', entityLabel: 'Northstar Offshore Wind · Base Case', persona: 'analyst', timestamp: '2026-12-12T09:05:00Z', summary: 'Compared Base Case, High Demand and Capital Cost Pressure for Northstar Offshore Wind.' },
  { id: 'a04', type: 'report.generated', entityType: 'report', entityId: 'rep-seed-1', entityLabel: 'Executive portfolio summary', persona: 'executive', timestamp: '2026-12-12T16:30:00Z', summary: 'Generated an executive portfolio summary report for 6 active projects.' },
  { id: 'a05', type: 'scenario.saved', entityType: 'scenario', entityId: 's03', entityLabel: 'Northstar Offshore Wind · Capital Cost Pressure', persona: 'analyst', timestamp: '2026-12-15T11:45:00Z', summary: 'Saved revised Capital Cost Pressure assumptions (+18% capex adjustment, +1 year delay).' },
  { id: 'a06', type: 'decision.created', entityType: 'decision', entityId: 'd01', entityLabel: 'Sanction Northstar Offshore Wind through final investment decision', persona: 'analyst', timestamp: '2026-12-19T15:50:00Z', summary: 'Created decision D01 linking Base Case, High Demand and Capital Cost Pressure.' },
  { id: 'a07', type: 'decision.submitted', entityType: 'decision', entityId: 'd01', entityLabel: 'Sanction Northstar Offshore Wind through final investment decision', persona: 'analyst', timestamp: '2026-12-19T16:05:00Z', summary: 'Submitted D01 for review with refreshed capital cost commentary.' },
  { id: 'a08', type: 'decision.created', entityType: 'decision', entityId: 'd02', entityLabel: 'Approve phase-two capacity at Meridian Solar Park', persona: 'analyst', timestamp: '2026-12-16T10:30:00Z', summary: 'Created draft decision D02 linking Meridian Solar Park scenarios.' },
  { id: 'a09', type: 'decision.submitted', entityType: 'decision', entityId: 'd03', entityLabel: 'Approve co-located battery expansion at Horizon Battery Hub', persona: 'project-manager', timestamp: '2026-12-22T16:45:00Z', summary: 'Submitted D03 for review with base and capital cost pressure scenarios.' },
  { id: 'a10', type: 'decision.changes_requested', entityType: 'decision', entityId: 'd03', entityLabel: 'Approve co-located battery expansion at Horizon Battery Hub', persona: 'executive', timestamp: '2026-12-23T11:15:00Z', summary: 'Requested revised supplier quotes for D03.' },
  { id: 'a11', type: 'decision.submitted', entityType: 'decision', entityId: 'd04', entityLabel: 'Grid interconnection investment for Baltic Energy Link', persona: 'analyst', timestamp: '2026-12-23T13:15:00Z', summary: 'Submitted D04 for review with base and accelerated decarbonization scenarios.' },
  { id: 'a12', type: 'decision.approved', entityType: 'decision', entityId: 'd04', entityLabel: 'Grid interconnection investment for Baltic Energy Link', persona: 'executive', timestamp: '2026-12-24T09:20:00Z', summary: 'Approved D04 for further assessment only; not a financial commitment.' },
  { id: 'a13', type: 'decision.archived', entityType: 'decision', entityId: 'd05', entityLabel: 'Gulf Horizon Gas Plant — carbon price exposure review', persona: 'executive', timestamp: '2026-12-27T10:05:00Z', summary: 'Archived D05 pending a sector regulatory update.' },
  { id: 'a14', type: 'project.updated', entityType: 'project', entityId: 'p03', entityLabel: 'Horizon Battery Hub', persona: 'project-manager', timestamp: '2026-12-22T16:40:00Z', summary: 'Attached revised supplier cost indication to Horizon Battery Hub review package.' },
  { id: 'a15', type: 'scenario.edited', entityType: 'scenario', entityId: 's10', entityLabel: 'Horizon Battery Hub · Capital Cost Pressure', persona: 'analyst', timestamp: '2026-12-22T16:45:00Z', summary: 'Updated Capital Cost Pressure capex adjustment for Horizon Battery Hub.' },
  { id: 'a16', type: 'report.generated', entityType: 'report', entityId: 'rep-seed-2', entityLabel: 'Project investment brief — Northstar Offshore Wind', persona: 'analyst', timestamp: '2026-12-23T09:50:00Z', summary: 'Generated a project investment brief for Northstar Offshore Wind.' },
  { id: 'a17', type: 'scenario.compared', entityType: 'scenario', entityId: 's09', entityLabel: 'Horizon Battery Hub · Base Case', persona: 'analyst', timestamp: '2026-12-23T14:10:00Z', summary: 'Compared Base Case and Capital Cost Pressure for Horizon Battery Hub.' },
  { id: 'a18', type: 'source.refreshed', entityType: 'source', entityId: 'BP_2026_Q3', entityLabel: 'BP Third Quarter 2026 Results', persona: 'analyst', timestamp: '2026-12-28T08:05:00Z', summary: 'Verified offline snapshot refresh for BP Third Quarter 2026 Results; last verified snapshot retained.' },
];

export function buildActivities(): ActivityEntry[] {
  return ACTIVITY_SEEDS.map((a) => ({ ...a, timestamp: iso(a.timestamp) }));
}

export interface SeedWorkspace {
  projects: Project[];
  scenarios: Scenario[];
  decisions: Decision[];
  activities: ActivityEntry[];
}

export function buildSeedWorkspace(): SeedWorkspace {
  const projects = buildProjects();
  const scenarios = buildScenarios(projects);
  const seedActivities = buildActivities();
  const decisions = buildDecisions(projects, scenarios, seedActivities);
  // Merge decision-generated activity entries not already present in the historic seed.
  const existing = new Set(seedActivities.map((a) => a.id));
  const extra: ActivityEntry[] = [];
  decisions.forEach((d) => {
    d.activityIds.forEach((aid) => {
      if (!existing.has(aid)) {
        const found = findDecisionActivity(d, aid);
        if (found) {
          extra.push(found);
          existing.add(aid);
        }
      }
    });
  });
  const activities = [...seedActivities, ...extra].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return { projects, scenarios, decisions, activities };
}

function findDecisionActivity(d: Decision, activityId: string): ActivityEntry | null {
  const lastNote = d.reviewNotes[d.reviewNotes.length - 1];
  if (activityId === `${d.id}-act-changes`) {
    return { id: activityId, type: 'decision.changes_requested', entityType: 'decision', entityId: d.id, entityLabel: d.title, persona: 'executive', timestamp: d.updatedAt, summary: `${d.id.toUpperCase()} changes requested: ${lastNote?.text ?? ''}` };
  }
  if (activityId === `${d.id}-act-approved`) {
    return { id: activityId, type: 'decision.approved', entityType: 'decision', entityId: d.id, entityLabel: d.title, persona: 'executive', timestamp: d.updatedAt, summary: `${d.id.toUpperCase()} approved for further assessment: ${lastNote?.text ?? ''}` };
  }
  if (activityId === `${d.id}-act-archived`) {
    return { id: activityId, type: 'decision.archived', entityType: 'decision', entityId: d.id, entityLabel: d.title, persona: 'executive', timestamp: d.updatedAt, summary: `${d.id.toUpperCase()} archived.` };
  }
  const m = activityId.match(/-act-note-(\d+)$/);
  if (m) {
    const note = d.reviewNotes[Number(m[1]) - 1];
    if (note) {
      const isSubmit = Number(m[1]) === 1 && note.author === 'analyst';
      return { id: activityId, type: isSubmit ? 'decision.submitted' : 'decision.reviewed', entityType: 'decision', entityId: d.id, entityLabel: d.title, persona: note.author, timestamp: note.timestamp, summary: `${d.id.toUpperCase()} ${isSubmit ? 'submitted for review' : 'review note'}: ${note.text}` };
    }
  }
  return null;
}
