import { describe, expect, it } from 'vitest';
import {
  activityCsv,
  bpLabCsv,
  csvEscape,
  decisionCsv,
  emissionsCsv,
  factsCsv,
  portfolioCsv,
  projectEligibility,
  scenariosCsv,
  sourcesCsv,
  toCsv,
} from '@/domain/export';
import { createInitialState } from '@/store/persistence';
import { evaluateBpLab } from '@/domain/bpLab';

const state = createInitialState();
const lines = (csv: string) => csv.trim().split('\r\n');
const cols = (line: string) => line.split(',');

describe('csv primitives', () => {
  it('escapes commas, quotes, newlines and nullish values', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
    expect(csvEscape(null)).toBe('');
    expect(csvEscape(undefined)).toBe('');
    expect(csvEscape(12.5)).toBe('12.5');
    expect(csvEscape(Number.NaN)).toBe('');
  });

  it('builds CRLF-terminated CSV with a header row', () => {
    const csv = toCsv(['a', 'b'], [[1, 'x,y'], [null, 'z']]);
    expect(csv).toBe('a,b\r\n1,"x,y"\r\n,z\r\n');
  });
});

describe('domain CSV exports', () => {
  it('exports the full portfolio register with one row per project', () => {
    const csv = portfolioCsv(state.projects);
    const rows = lines(csv);
    expect(rows[0]).toContain('projectId');
    expect(rows[0]).toContain('npvUsdM');
    expect(rows).toHaveLength(state.projects.length + 1);
    for (const p of state.projects) expect(csv).toContain(p.id);
  });

  it('exports modeled operational emissions for every project', () => {
    const rows = lines(emissionsCsv(state.projects));
    expect(rows[0]).toContain('annualOperationalEmissionsTCO2e');
    expect(rows).toHaveLength(state.projects.length + 1);
    expect(rows[1]).toContain('Operational only');
    expect(rows.slice(1).every((r) => r.includes('synthetic demonstration data'))).toBe(true);
  });

  it('exports scenario assumptions and results for every scenario', () => {
    const rows = lines(scenariosCsv(state.scenarios, state.projects));
    expect(rows[0]).toContain('scenarioId');
    expect(rows[0]).toContain('npvUsdM');
    expect(rows).toHaveLength(state.scenarios.length + 1);
    for (const s of state.scenarios) expect(rows.some((r) => r.startsWith(`${s.id},`))).toBe(true);
  });

  it('exports one decision row per linked scenario', () => {
    const d = state.decisions.find((x) => x.scenarioIds.length >= 2) ?? state.decisions[0];
    const rows = lines(decisionCsv(d, state.scenarios, state.projects));
    expect(rows[0]).toBe('decisionId,title,status,scenarioId,scenarioName,npvUsdM,lifetimeEmissionsTCO2e,capitalRequirementUsdM,lifetimeOutputUnits');
    expect(rows).toHaveLength(d.scenarioIds.length + 1);
    const single = decisionCsv({ ...d, scenarioIds: [] }, state.scenarios, state.projects);
    expect(lines(single)).toHaveLength(1);
  });

  it('exports all verified facts with provenance columns', () => {
    const rows = lines(factsCsv(state.facts));
    expect(rows[0]).toContain('factId');
    expect(rows[0]).toContain('sourceId');
    expect(rows[0]).toContain('accountingBasis');
    expect(rows.length).toBeGreaterThanOrEqual(state.facts.length + 1);
    // Ranges are flattened to low-high and nulls to empty cells.
    expect(rows.some((r) => r.includes('13000-15000'))).toBe(true);
  });

  it('exports the source catalog with snapshot status', () => {
    const csv = sourcesCsv(state.sources);
    const rows = lines(csv);
    expect(rows[0]).toBe('sourceId,name,category,type,status,lastPublication,lastSuccessfulRefresh,extractedFacts,hasSnapshot,url,licenseTerms');
    expect(rows).toHaveLength(state.sources.length + 1);
    expect(csv).toContain('BP_2026_Q3');
    expect(csv).toContain(',yes,');
    expect(csv).toContain(',no,');
  });

  it('exports the activity trail newest first', () => {
    const rows = lines(activityCsv(state.activities));
    expect(rows[0]).toBe('activityId,timestamp,type,entityType,entityId,entityLabel,persona,summary');
    expect(rows).toHaveLength(state.activities.length + 1);
    expect(rows[1].startsWith(`${state.activities[0].id},`)).toBe(true);
  });

  it('exports BP lab options with lifetime output units and the hypothetical data class', () => {
    const s = state.bpLab;
    const results: Record<string, ReturnType<typeof evaluateBpLab>['rows'][number]['result']> = {};
    for (const r of evaluateBpLab(s).rows) results[r.option.id] = r.result;
    const rows = lines(bpLabCsv(s.options, results));
    expect(rows[0]).toContain('optionId');
    expect(rows[0]).toContain('lifetimeOutputUnit');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toContain('MMboe');
    expect(rows[2]).toContain('MMbbl');
    expect(rows[3]).toContain('MWh');
    for (const r of rows.slice(1)) expect(r).toContain('hypothetical illustrative option; model output');
    // Every row has the same number of columns as the header.
    expect(cols(rows[0])).toHaveLength(11);
    for (const r of rows.slice(1)) expect(cols(r)).toHaveLength(11);
  });

  it('flags levelized-cost eligibility by asset type', () => {
    const eligible = state.projects.filter(projectEligibility).map((p) => p.assetType);
    expect(eligible).toContain('Offshore wind');
    expect(eligible).toContain('Solar');
    expect(eligible).not.toContain('Refining');
  });
});
