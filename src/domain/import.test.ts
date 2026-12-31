import { describe, expect, it } from 'vitest';
import {
  IMPORT_COLUMNS,
  IMPORT_FACT_TYPES,
  IMPORT_TEMPLATE_CSV,
  buildImportCommit,
  parseCsv,
  parseImportCsv,
} from '@/domain/import';
import { createInitialState } from '@/store/persistence';
import type { SourceRecord } from '@/types/models';

const state = createInitialState();
const sources: SourceRecord[] = state.sources;
const existingFacts = state.facts;

const opts = { defaultSourceId: 'EXT_EIA', sources, existingFacts };

const HEADER = 'metricId,metricName,value,unit,periodLabel,factType,sourceId,notes';

describe('parseCsv', () => {
  it('parses plain, quoted, escaped-quote and CRLF content into trimmed cells', () => {
    const csv = '\uFEFFa,b,c\r\n1,"hello, world","say ""hi"""\r\n2,,\r\n';
    const p = parseCsv(csv);
    expect(p.error).toBeNull();
    expect(p.rows).toHaveLength(3);
    expect(p.rows[0].cells).toEqual(['a', 'b', 'c']);
    expect(p.rows[1].cells).toEqual(['1', 'hello, world', 'say "hi"']);
    expect(p.rows[1].line).toBe(2);
    expect(p.rows[2].cells).toEqual(['2', '', '']);
    expect(p.rows[2].line).toBe(3);
  });

  it('supports newlines inside quoted fields and skips blank rows', () => {
    const csv = 'a,b\n\n"line one\nline two",x\n\n';
    const p = parseCsv(csv);
    expect(p.error).toBeNull();
    expect(p.rows).toHaveLength(2);
    expect(p.rows[1].cells).toEqual(['line one\nline two', 'x']);
    expect(p.rows[1].line).toBe(3);
  });

  it('reports an unterminated quoted field', () => {
    const p = parseCsv('a,b\n"oops,x\n');
    expect(p.error).toMatch(/Unterminated quoted field/i);
    expect(p.rows).toEqual([]);
  });
});

describe('parseImportCsv — validation', () => {
  it('accepts the bundled template row as a single valid row', () => {
    const preview = parseImportCsv(IMPORT_TEMPLATE_CSV, opts);
    expect(preview.fatal).toBeNull();
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0].status).toBe('valid');
    expect(preview.rows[0].metricId).toBe('example_imported_metric');
    expect(preview.rows[0].value).toBe(12.5);
    expect(preview.rows[0].factType).toBe('external');
    expect(preview.rows[0].sourceId).toBe('EXT_EIA');
    expect(preview.validCount).toBe(1);
    expect(preview.canImport).toBe(true);
  });

  it('returns fatal messages for empty input, a header-only file and missing required columns', () => {
    expect(parseImportCsv('   ', opts).fatal).toMatch(/Paste CSV rows/i);
    expect(parseImportCsv(HEADER, opts).fatal).toMatch(/at least one data row/i);
    const bad = parseImportCsv('metricId,metricName,value\nfoo,Bar,1', opts);
    expect(bad.fatal).toMatch(/missing required column/i);
    expect(bad.fatal).toMatch(/unit/);
    expect(bad.fatal).toMatch(/periodLabel/);
    expect(bad.canImport).toBe(false);
  });

  it('accepts header aliases and ignores unknown columns with a note', () => {
    const csv = 'id,name,amount,units,period,type,source,note,extra\nimported_metric,Imported metric,"1,250",USD million,FY 2026,external,EXT_EIA,note here,ignored';
    const p = parseImportCsv(csv, opts);
    expect(p.fatal).toBeNull();
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0].status).toBe('valid');
    expect(p.rows[0].metricId).toBe('imported_metric');
    expect(p.rows[0].value).toBe(1250);
    expect(p.rows[0].factType).toBe('external');
    expect(p.rows[0].sourceId).toBe('EXT_EIA');
    expect(p.rows[0].messages.some((m) => /Ignored unknown column: extra/i.test(m))).toBe(true);
  });

  it('rejects rows with invalid metric ids, non-numeric values, bad types and unknown sources', () => {
    const csv = [
      HEADER,
      'Bad-Id,Metric,10,USD million,FY 2026,external,EXT_EIA,',
      'ok_metric,Metric,twelve,USD million,FY 2026,external,EXT_EIA,',
      'ok_metric_2,Metric,10,USD million,FY 2026,forecast,EXT_EIA,',
      'ok_metric_3,Metric,10,USD million,FY 2026,external,NOT_A_SOURCE,',
      ',Metric,10,USD million,FY 2026,external,EXT_EIA,',
      'ok_metric_4,Metric,10,,FY 2026,external,EXT_EIA,',
    ].join('\n');
    const p = parseImportCsv(csv, opts);
    expect(p.invalidCount).toBe(6);
    expect(p.validCount).toBe(0);
    expect(p.canImport).toBe(false);
    const msgs = p.rows.map((r) => r.messages.join(' ')).join(' | ');
    expect(msgs).toMatch(/lowercase letters, digits and underscores/);
    expect(msgs).toMatch(/is not a single number/);
    expect(msgs).toMatch(/factType “forecast” is not one of/);
    expect(msgs).toMatch(/not in the source catalog/);
    expect(msgs).toMatch(/metricId is required/);
    expect(msgs).toMatch(/unit is required/);
  });

  it('defaults missing factType to external and missing sourceId to the selected default source', () => {
    const csv = 'metricId,metricName,value,unit,periodLabel\nimported_default,Imported default,7.5,index,FY 2026';
    const p = parseImportCsv(csv, opts);
    expect(p.rows[0].status).toBe('valid');
    expect(p.rows[0].factType).toBe('external');
    expect(p.rows[0].sourceId).toBe('EXT_EIA');
    expect(IMPORT_FACT_TYPES).toContain('demo');
  });
});

describe('parseImportCsv — conflicts and duplicates never overwrite', () => {
  it('flags a conflicting value for a verified public fact and preserves the stored value text', () => {
    const csv = [HEADER, 'operating_cash_flow,Operating cash flow,15000,USD million,Q3 2026,actual,BP_2026_Q3,'].join('\n');
    const p = parseImportCsv(csv, opts);
    expect(p.rows[0].status).toBe('conflict');
    expect(p.conflictCount).toBe(1);
    expect(p.validCount).toBe(0);
    expect(p.canImport).toBe(false);
    expect(p.rows[0].existing).toMatchObject({ valueText: '14,829 USD million', sourceId: 'BP_2026_Q3', periodLabel: 'Q3 2026' });
    expect(p.rows[0].messages.join(' ')).toMatch(/prior value is preserved and this row will not be imported/i);
  });

  it('flags an identical value for a stored fact as a duplicate and skips it', () => {
    const csv = [HEADER, 'operating_cash_flow,Operating cash flow,14829,USD million,Q3 2026,actual,BP_2026_Q3,'].join('\n');
    const p = parseImportCsv(csv, opts);
    expect(p.rows[0].status).toBe('duplicate');
    expect(p.duplicateCount).toBe(1);
    expect(p.validCount).toBe(0);
    expect(p.rows[0].messages.join(' ')).toMatch(/Identical to stored fact/i);
    expect(p.rows[0].messages.join(' ')).toMatch(/verified public fact/);
  });

  it('detects duplicates and contradictions within the same file', () => {
    const csv = [
      HEADER,
      'new_metric,New metric,10,units,FY 2026,external,EXT_EIA,',
      'new_metric,New metric,10,units,FY 2026,external,EXT_EIA,',
      'new_metric,New metric,11,units,FY 2026,external,EXT_EIA,',
    ].join('\n');
    const p = parseImportCsv(csv, opts);
    expect(p.rows.map((r) => r.status)).toEqual(['valid', 'duplicate', 'conflict']);
    expect(p.rows[1].messages.join(' ')).toMatch(/Duplicate of line 2/i);
    expect(p.rows[2].messages.join(' ')).toMatch(/Contradicts line 2/i);
    expect(p.validCount).toBe(1);
  });

  it('does not mutate the stored facts or sources during validation', () => {
    const factsBefore = JSON.stringify(state.facts);
    const sourcesBefore = JSON.stringify(sources);
    parseImportCsv([HEADER, 'operating_cash_flow,Operating cash flow,99999,USD million,Q3 2026,actual,BP_2026_Q3,', 'new_ok,Metric,5,units,FY 2026,external,EXT_EIA,'].join('\n'), opts);
    expect(JSON.stringify(state.facts)).toBe(factsBefore);
    expect(JSON.stringify(sources)).toBe(sourcesBefore);
  });
});

describe('buildImportCommit', () => {
  const NOW = '2026-12-28T10:00:00.000Z';
  const base = { fileName: 'import.csv', persona: 'analyst' as const, nowIso: NOW, existingBatches: state.importBatches };

  it('imports only valid rows, flags them for review and reports the blocked conflicts', () => {
    const csv = [
      HEADER,
      'regional_price_proxy,Regional price proxy,42.5,USD/MWh,FY 2026,external,EXT_EIA,analyst estimate',
      'operating_cash_flow,Operating cash flow,15000,USD million,Q3 2026,actual,BP_2026_Q3,',
      'operating_cash_flow,Operating cash flow,14829,USD million,Q3 2026,actual,BP_2026_Q3,',
    ].join('\n');
    const preview = parseImportCsv(csv, opts);
    const commit = buildImportCommit(preview, base);
    expect(commit).not.toBeNull();
    expect(commit!.facts).toHaveLength(1);
    const fact = commit!.facts[0];
    expect(fact.id).toBe('imp-1-1');
    expect(fact.metricId).toBe('regional_price_proxy');
    expect(fact.value).toBe(42.5);
    expect(fact.verification).toBe('needs_review');
    expect(fact.factType).toBe('external');
    expect(fact.sourceId).toBe('EXT_EIA');
    expect(fact.notes).toContain('manually imported from import.csv');
    expect(fact.notes).toContain('analyst estimate');
    expect(fact.retrievedAt).toBe(NOW);
    expect(commit!.batch).toMatchObject({ id: 'batch-1', sourceId: 'EXT_EIA', fileName: 'import.csv', importedBy: 'analyst', acceptedCount: 1, conflictCount: 2, factIds: ['imp-1-1'], importedAt: NOW });
    expect(commit!.sourceUpdates).toEqual([{ sourceId: 'EXT_EIA', extractedFactsDelta: 1, timestamp: NOW }]);
  });

  it('returns null when there are no valid rows (conflicts alone cannot be imported)', () => {
    const csv = [HEADER, 'operating_cash_flow,Operating cash flow,15000,USD million,Q3 2026,actual,BP_2026_Q3,'].join('\n');
    expect(buildImportCommit(parseImportCsv(csv, opts), base)).toBeNull();
  });

  it('increments batch ids and attributes multi-source imports to "multiple"', () => {
    const csv = [
      HEADER,
      'multi_metric_a,Metric A,1,units,FY 2026,external,EXT_EIA,',
      'multi_metric_b,Metric B,2,units,FY 2026,external,EXT_IEA,',
    ].join('\n');
    const preview = parseImportCsv(csv, opts);
    const first = buildImportCommit(preview, base)!;
    expect(first.batch.id).toBe('batch-1');
    expect(first.batch.sourceId).toBe('multiple');
    expect(first.facts.map((f) => f.id)).toEqual(['imp-1-1', 'imp-1-2']);
    expect(first.sourceUpdates.map((u) => u.sourceId).sort()).toEqual(['EXT_EIA', 'EXT_IEA']);
    const second = buildImportCommit(preview, { ...base, existingBatches: [first.batch] })!;
    expect(second.batch.id).toBe('batch-2');
    expect(second.facts.map((f) => f.id)).toEqual(['imp-2-1', 'imp-2-2']);
  });

  it('exposes the documented column list', () => {
    expect([...IMPORT_COLUMNS]).toEqual(['metricId', 'metricName', 'value', 'unit', 'periodLabel', 'factType', 'sourceId', 'notes']);
  });
});
