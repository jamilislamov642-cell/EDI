// Regional intelligence data. All demand, mix and price series here are SYNTHETIC
// demonstration data (clearly labeled in the UI). They are not IEA, EIA or BP forecasts.

import type { Project, RegionId } from '@/types/models';
import { fmtPct, fmtUsdM } from '@/domain/format';
import { projectBaseResultCached, isCommitted } from '@/domain/portfolio';

export interface RegionProfile {
  id: RegionId;
  name: string;
  shortName: string;
  description: string;
  /** approximate focus point for the region map */
  focus: { latitude: number; longitude: number; zoom: number };
  history: Array<{ year: number; demandTWh: number }>;
  growth: { base: number; high: number; low: number };
  mix: Array<{ source: string; share: number }>;
  priceAssumptions: { powerUsdPerMWh: number; gasUsdPerMmBtu: number; carbonUsdPerT: number };
  capacityGapGW: number;
  drivers: string[];
}

export const FORECAST_START_YEAR = 2026;
export const FORECAST_END_YEAR = 2050;
export const HORIZON_OPTIONS = [2030, 2035, 2040, 2045, 2050];

function hist(points: Array<[number, number]>): Array<{ year: number; demandTWh: number }> {
  return points.map(([year, demandTWh]) => ({ year, demandTWh }));
}

export const REGION_PROFILES: RegionProfile[] = [
  {
    id: 'Europe',
    name: 'Europe',
    shortName: 'EU',
    description: 'Mature, policy-driven market with high carbon pricing, electrification of heat and transport, and offshore wind build-out.',
    focus: { latitude: 52, longitude: 14, zoom: 2.6 },
    history: hist([[2019, 3880], [2020, 3690], [2021, 3820], [2022, 3760], [2023, 3700], [2024, 3790], [2025, 3860]]),
    growth: { base: 0.011, high: 0.021, low: 0.004 },
    mix: [
      { source: 'Wind', share: 19 },
      { source: 'Solar', share: 11 },
      { source: 'Hydro', share: 11 },
      { source: 'Nuclear', share: 22 },
      { source: 'Gas', share: 17 },
      { source: 'Oil', share: 2 },
      { source: 'Coal', share: 10 },
      { source: 'Other', share: 8 },
    ],
    priceAssumptions: { powerUsdPerMWh: 82, gasUsdPerMmBtu: 11.5, carbonUsdPerT: 78 },
    capacityGapGW: 140,
    drivers: ['Electrification of heating and road transport', 'Renewables permitting reform', 'Industrial demand for green hydrogen'],
  },
  {
    id: 'North America',
    name: 'North America',
    shortName: 'NA',
    description: 'Large, gas-rich market with rapid data-centre load growth alongside utility-scale solar and storage build-out.',
    focus: { latitude: 40, longitude: -98, zoom: 2.2 },
    history: hist([[2019, 4280], [2020, 4160], [2021, 4280], [2022, 4380], [2023, 4390], [2024, 4470], [2025, 4560]]),
    growth: { base: 0.014, high: 0.028, low: 0.004 },
    mix: [
      { source: 'Wind', share: 11 },
      { source: 'Solar', share: 7 },
      { source: 'Hydro', share: 7 },
      { source: 'Nuclear', share: 19 },
      { source: 'Gas', share: 41 },
      { source: 'Oil', share: 1 },
      { source: 'Coal', share: 10 },
      { source: 'Other', share: 4 },
    ],
    priceAssumptions: { powerUsdPerMWh: 58, gasUsdPerMmBtu: 3.1, carbonUsdPerT: 24 },
    capacityGapGW: 115,
    drivers: ['Data-centre and onshoring load growth', 'Cheap Henry Hub gas', 'Storage tax incentives'],
  },
  {
    id: 'Asia Pacific',
    name: 'Asia Pacific',
    shortName: 'APAC',
    description: 'Fastest-growing demand region, coal-heavy mix in transition, with solar, storage and grid investment needed to keep pace.',
    focus: { latitude: 12, longitude: 112, zoom: 2.2 },
    history: hist([[2019, 6820], [2020, 6680], [2021, 7080], [2022, 7250], [2023, 7480], [2024, 7760], [2025, 8050]]),
    growth: { base: 0.026, high: 0.040, low: 0.014 },
    mix: [
      { source: 'Wind', share: 9 },
      { source: 'Solar', share: 12 },
      { source: 'Hydro', share: 14 },
      { source: 'Nuclear', share: 6 },
      { source: 'Gas', share: 22 },
      { source: 'Oil', share: 6 },
      { source: 'Coal', share: 26 },
      { source: 'Other', share: 5 },
    ],
    priceAssumptions: { powerUsdPerMWh: 71, gasUsdPerMmBtu: 12.8, carbonUsdPerT: 28 },
    capacityGapGW: 320,
    drivers: ['Industrialisation and urbanisation', 'LNG import growth', 'Grid bottlenecks for renewables'],
  },
  {
    id: 'Middle East',
    name: 'Middle East',
    shortName: 'ME',
    description: 'Low-cost hydrocarbons and record-low solar tariffs; demand growth from industry and cooling with emerging storage and wind.',
    focus: { latitude: 26, longitude: 48, zoom: 3.2 },
    history: hist([[2019, 1130], [2020, 1110], [2021, 1170], [2022, 1220], [2023, 1260], [2024, 1310], [2025, 1360]]),
    growth: { base: 0.018, high: 0.031, low: 0.008 },
    mix: [
      { source: 'Wind', share: 1 },
      { source: 'Solar', share: 4 },
      { source: 'Hydro', share: 1 },
      { source: 'Nuclear', share: 2 },
      { source: 'Gas', share: 52 },
      { source: 'Oil', share: 34 },
      { source: 'Coal', share: 1 },
      { source: 'Other', share: 5 },
    ],
    priceAssumptions: { powerUsdPerMWh: 46, gasUsdPerMmBtu: 3.4, carbonUsdPerT: 9 },
    capacityGapGW: 75,
    drivers: ['Cooling demand and industrial diversification', 'Competitive solar auctions', 'Green hydrogen export ambitions'],
  },
  {
    id: 'South America',
    name: 'South America',
    shortName: 'SA',
    description: 'Hydro-dominated, high-renewable power system with strong wind and solar resource quality and mining-driven corporate PPAs.',
    focus: { latitude: -18, longitude: -58, zoom: 2.2 },
    history: hist([[2019, 760], [2020, 730], [2021, 770], [2022, 790], [2023, 810], [2024, 835], [2025, 860]]),
    growth: { base: 0.020, high: 0.033, low: 0.009 },
    mix: [
      { source: 'Wind', share: 8 },
      { source: 'Solar', share: 5 },
      { source: 'Hydro', share: 52 },
      { source: 'Nuclear', share: 2 },
      { source: 'Gas', share: 15 },
      { source: 'Oil', share: 8 },
      { source: 'Coal', share: 3 },
      { source: 'Other', share: 7 },
    ],
    priceAssumptions: { powerUsdPerMWh: 55, gasUsdPerMmBtu: 4.2, carbonUsdPerT: 15 },
    capacityGapGW: 60,
    drivers: ['Mining and industrial corporate PPAs', 'Transmission bottlenecks', 'Hydro variability and drought risk'],
  },
  {
    id: 'Africa',
    name: 'Africa',
    shortName: 'AF',
    description: 'Fastest percentage demand growth from a low base; large resource potential constrained by grid and offtake credit quality.',
    focus: { latitude: 2, longitude: 20, zoom: 2.2 },
    history: hist([[2019, 610], [2020, 600], [2021, 630], [2022, 650], [2023, 675], [2024, 700], [2025, 725]]),
    growth: { base: 0.032, high: 0.048, low: 0.018 },
    mix: [
      { source: 'Wind', share: 3 },
      { source: 'Solar', share: 5 },
      { source: 'Hydro', share: 17 },
      { source: 'Nuclear', share: 2 },
      { source: 'Gas', share: 38 },
      { source: 'Oil', share: 14 },
      { source: 'Coal', share: 17 },
      { source: 'Other', share: 4 },
    ],
    priceAssumptions: { powerUsdPerMWh: 64, gasUsdPerMmBtu: 6.5, carbonUsdPerT: 12 },
    capacityGapGW: 95,
    drivers: ['Population and industrial demand growth', 'Grid reliability and access', 'Distributed solar and storage economics'],
  },
];

export function regionProfile(id: RegionId): RegionProfile {
  return REGION_PROFILES.find((r) => r.id === id) ?? REGION_PROFILES[0];
}

export interface DemandPoint {
  year: number;
  historical: number | null;
  base: number | null;
  high: number | null;
  low: number | null;
  band: [number, number] | null;
}

export function demandForecast(region: RegionProfile, horizonYear: number): DemandPoint[] {
  const lastHist = region.history[region.history.length - 1];
  const points: DemandPoint[] = region.history.map((h) => ({
    year: h.year,
    historical: h.demandTWh,
    base: null,
    high: null,
    low: null,
    band: null,
  }));
  points.push({ year: lastHist.year, historical: lastHist.demandTWh, base: lastHist.demandTWh, high: lastHist.demandTWh, low: lastHist.demandTWh, band: [lastHist.demandTWh, lastHist.demandTWh] });
  let base = lastHist.demandTWh;
  let high = lastHist.demandTWh;
  let low = lastHist.demandTWh;
  for (let y = FORECAST_START_YEAR; y <= Math.min(FORECAST_END_YEAR, Math.max(horizonYear, FORECAST_START_YEAR)); y++) {
    base *= 1 + region.growth.base;
    high *= 1 + region.growth.base + (region.growth.high - region.growth.base) * 0.85;
    low *= 1 + region.growth.base - (region.growth.base - region.growth.low) * 0.85;
    points.push({ year: y, historical: null, base, high, low, band: [low, high] });
  }
  return points;
}

export interface RegionInsights {
  horizonYear: number;
  baseDemandTWh: number;
  highDemandTWh: number;
  lowDemandTWh: number;
  baseGrowthPct: number;
  highVsBasePct: number;
  lowVsBasePct: number;
  baseCagr: number;
  statements: string[];
}

export function regionInsights(region: RegionProfile, horizonYear: number): RegionInsights {
  const lastHist = region.history[region.history.length - 1];
  const years = horizonYear - lastHist.year;
  const base = lastHist.demandTWh * Math.pow(1 + region.growth.base, years);
  const highBase = 1 + region.growth.base + (region.growth.high - region.growth.base) * 0.85;
  const lowBase = 1 + region.growth.base - (region.growth.base - region.growth.low) * 0.85;
  const high = lastHist.demandTWh * Math.pow(highBase, years);
  const low = lastHist.demandTWh * Math.pow(lowBase, years);
  const baseGrowthPct = base / lastHist.demandTWh - 1;
  const highVsBasePct = high / base - 1;
  const lowVsBasePct = low / base - 1;
  const cagr = Math.pow(1 + region.growth.base, 1) - 1;
  const statements: string[] = [
    `Under the high-demand path, projected ${region.name} demand in ${horizonYear} is ${fmtPct(highVsBasePct, 1)} above the base path (${Math.round(high).toLocaleString('en-US')} TWh vs ${Math.round(base).toLocaleString('en-US')} TWh).`,
    `Base-path demand grows ${fmtPct(baseGrowthPct, 1)} from ${lastHist.year} to ${horizonYear} (${(lastHist.demandTWh).toFixed(0)} TWh → ${Math.round(base).toLocaleString('en-US')} TWh), a ${fmtPct(cagr, 1)} annual growth rate.`,
    `Under the low-demand path, projected ${region.name} demand in ${horizonYear} is ${fmtPct(Math.abs(lowVsBasePct), 1)} below the base path (${Math.round(low).toLocaleString('en-US')} TWh).`,
  ];
  return { horizonYear, baseDemandTWh: base, highDemandTWh: high, lowDemandTWh: low, baseGrowthPct, highVsBasePct, lowVsBasePct, baseCagr: cagr, statements };
}

export interface RegionOpportunity {
  region: RegionId;
  projectCount: number;
  committedCount: number;
  pipelineCapital: number;
  committedCapital: number;
  modeledNpv: number;
  projectNames: string[];
  opportunityScore: number;
  statement: string;
}

export function regionOpportunity(region: RegionProfile, projects: Project[], horizonYear: number): RegionOpportunity {
  const inRegion = projects.filter((p) => p.region === region.id);
  const committed = inRegion.filter(isCommitted);
  const pipelineCapital = inRegion.reduce((s, p) => s + p.capitalCost, 0);
  const committedCapital = committed.reduce((s, p) => s + p.capitalCost, 0);
  const npv = committed.reduce((s, p) => s + projectBaseResultCached(p).npv, 0);
  const ins = regionInsights(region, horizonYear);
  // Transparent application-defined screening score (0-100): demand growth, high-demand upside, pipeline depth.
  const growthScore = Math.min(1, region.growth.base / 0.035) * 45;
  const upsideScore = Math.min(1, ins.highVsBasePct / 0.35) * 25;
  const pipelineScore = Math.min(1, pipelineCapital / 3000) * 30;
  const opportunityScore = Math.round(growthScore + upsideScore + pipelineScore);
  const statement =
    inRegion.length === 0
      ? `No demonstration projects are located in ${region.name}.`
      : `${region.name} hosts ${inRegion.length} demonstration project${inRegion.length > 1 ? 's' : ''} (${committed.length} committed or operating) with ${fmtUsdM(pipelineCapital)} total capital across the pipeline and ${fmtUsdM(npv)} modeled base-case NPV from committed assets.`;
  return {
    region: region.id,
    projectCount: inRegion.length,
    committedCount: committed.length,
    pipelineCapital,
    committedCapital,
    modeledNpv: npv,
    projectNames: inRegion.map((p) => p.name),
    opportunityScore,
    statement,
  };
}

export const MIX_COLORS: Record<string, string> = {
  Wind: '#38D6C3',
  Solar: '#F4B860',
  Hydro: '#72A7FF',
  Nuclear: '#B59CFF',
  Gas: '#9AAAC0',
  Oil: '#F07178',
  Coal: '#6b7a90',
  Other: '#B8F34A',
};
