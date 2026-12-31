// Manual fact-import validation. Imported figures are always additive: a row that
// conflicts with an existing fact is flagged and never overwrites the stored value.

import type { FactRecord, FactType, ImportedFactBatch, PersonaId, SourceRecord } from '@/types/models';
import type { SourceUpdate } from '@/store/types';
import { sourceById } from '@/domain/bpFacts';

export const IMPORT_FACT_TYPES: FactType[] = ['external', 'estimate', 'guidance', 'target', 'actual', 'demo'];

export const IMPORT_COLUMNS = ['metricId', 'metricName', 'value', 'unit', 'periodLabel', 'factType', 'sourceId', 'notes'] as const;

export const IMPORT_COLUMN_HELP: Array<{ name: string; required: boolean; help: string }> = [
  { name: 'metricId', required: true, help: 'Lowercase identifier using letters, digits and underscores (e.g. example_metric). Combined with periodLabel it identifies a fact.' },
  { name: 'metricName', required: true, help: 'Human-readable name shown in the facts explorer.' },
  { name: 'value', required: true, help: 'A single number. Ranges, text and blanks are rejected by validation.' },
  { name: 'unit', required: true, help: 'Unit of the value, e.g. USD million, %, MMboe, tCO2e.' },
  { name: 'periodLabel', required: true, help: 'Reporting period, e.g. FY 2025 or Q3 2026.' },
  { name: 'factType', required: false, help: `One of: ${IMPORT_FACT_TYPES.join(', ')}. Defaults to external.` },
  { name: 'sourceId', required: false, help: 'A source ID from the catalog. Defaults to the selected import source.' },
  { name: 'notes', required: false, help: 'Optional context. Keep it short (up to 240 characters).' },
];

export const IMPORT_TEMPLATE_CSV = [
  IMPORT_COLUMNS.join(','),
  'example_imported_metric,Example imported metric,12.5,USD million,FY 2025,external,,"Replace this example row with figures from an authorised dataset"',
].join('\n');

export interface ParsedCsv {
  rows: Array<{ line: number; cells: string[] }>;
  error: string | null;
}

/** Minimal RFC-4180 style CSV parser: supports quoted fields, escaped quotes and newlines inside quotes. */
export function parseCsv(text: string): ParsedCsv {
  const src = text.replace(/^\uFEFF/, '');
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;
  let rowHasContent = false;

  const pushRow = () => {
    cells.push(field);
    field = '';
    const trimmed = cells.map((c) => c.trim());
    if (trimmed.some((c) => c !== '')) rows.push({ line: rowStartLine, cells: trimmed });
    cells = [];
    rowHasContent = false;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      if (field.trim() === '') {
        inQuotes = true;
        rowHasContent = true;
        field = '';
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === ',') {
      cells.push(field);
      field = '';
      rowHasContent = true;
      continue;
    }
    if (ch === '\r') continue;
    if (ch === '\n') {
      pushRow();
      line++;
      rowStartLine = line;
      continue;
    }
    field += ch;
    if (ch.trim() !== '') rowHasContent = true;
  }
  if (inQuotes) return { rows: [], error: `Unterminated quoted field starting on line ${rowStartLine}.` };
  if (field !== '' || cells.length > 0) pushRow();
  return { rows, error: null };
}

export type ImportRowStatus = 'valid' | 'duplicate' | 'conflict' | 'invalid';

export interface ImportPreviewRow {
  line: number;
  metricId: string;
  metricName: string;
  value: number | null;
  valueRaw: string;
  unit: string;
  periodLabel: string;
  factType: FactType;
  sourceId: string;
  notes: string;
  status: ImportRowStatus;
  messages: string[];
  existing?: { factId: string; valueText: string; sourceId: string; periodLabel: string };
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  validCount: number;
  duplicateCount: number;
  conflictCount: number;
  invalidCount: number;
  canImport: boolean;
  fatal: string | null;
}

export interface ParseImportOptions {
  defaultSourceId: string;
  sources: SourceRecord[];
  existingFacts: FactRecord[];
}

const HEADER_ALIASES: Record<string, string> = {
  metricid: 'metricId',
  id: 'metricId',
  metricname: 'metricName',
  metric: 'metricName',
  name: 'metricName',
  value: 'value',
  amount: 'value',
  unit: 'unit',
  units: 'unit',
  periodlabel: 'periodLabel',
  period: 'periodLabel',
  facttype: 'factType',
  type: 'factType',
  sourceid: 'sourceId',
  source: 'sourceId',
  notes: 'notes',
  note: 'notes',
};

function normHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function fmtExistingValue(v: FactRecord['value']): string {
  if (v === null || v === undefined) return 'Not disclosed';
  if (typeof v === 'number') return `${v.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
  if (typeof v === 'string') return v;
  return `${v.low}–${v.high}`;
}

const EMPTY_PREVIEW = (fatal: string): ImportPreview => ({
  rows: [],
  validCount: 0,
  duplicateCount: 0,
  conflictCount: 0,
  invalidCount: 0,
  canImport: false,
  fatal,
});

export function parseImportCsv(text: string, opts: ParseImportOptions): ImportPreview {
  const trimmed = text.trim();
  if (!trimmed) return EMPTY_PREVIEW('Paste CSV rows or choose a file to validate.');
  const parsed = parseCsv(trimmed);
  if (parsed.error) return EMPTY_PREVIEW(parsed.error);
  if (parsed.rows.length < 2) return EMPTY_PREVIEW('The import needs a header row and at least one data row.');

  const headerRow = parsed.rows[0];
  const columns = headerRow.cells.map((c) => HEADER_ALIASES[normHeader(c)] ?? normHeader(c));
  const idx = (name: string) => columns.indexOf(name);
  const missing = ['metricId', 'metricName', 'value', 'unit', 'periodLabel'].filter((c) => idx(c) === -1);
  if (missing.length > 0) {
    return EMPTY_PREVIEW(`Header is missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Expected header: ${IMPORT_COLUMNS.join(',')}.`);
  }
  const dupHeaders = columns.filter((c, i) => c && columns.indexOf(c) !== i);
  if (dupHeaders.length > 0) return EMPTY_PREVIEW(`Header contains duplicate column: ${[...new Set(dupHeaders)].join(', ')}.`);
  const unknown = columns.filter((c) => c && !(IMPORT_COLUMNS as readonly string[]).includes(c));
  const unknownNote = unknown.length > 0 ? `Ignored unknown column${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}.` : null;

  const sourceIds = new Set(opts.sources.map((s) => s.id));
  const cellAt = (cells: string[], name: string): string => {
    const i = idx(name);
    return i === -1 ? '' : (cells[i] ?? '').trim();
  };

  const rows: ImportPreviewRow[] = [];
  const seenInFile = new Map<string, ImportPreviewRow>();

  for (const { line, cells } of parsed.rows.slice(1)) {
    const messages: string[] = [];
    if (unknownNote) messages.push(unknownNote);
    const metricId = cellAt(cells, 'metricId').toLowerCase();
    const metricName = cellAt(cells, 'metricName');
    const valueRaw = cellAt(cells, 'value');
    const unit = cellAt(cells, 'unit');
    const periodLabel = cellAt(cells, 'periodLabel');
    const rawType = cellAt(cells, 'factType').toLowerCase();
    const rawSource = cellAt(cells, 'sourceId');
    const notes = cellAt(cells, 'notes');

    let invalid = false;
    if (!metricId) {
      messages.push('metricId is required.');
      invalid = true;
    } else if (!/^[a-z][a-z0-9_]{1,60}$/.test(metricId)) {
      messages.push('metricId must start with a letter and use lowercase letters, digits and underscores only.');
      invalid = true;
    }
    if (!metricName) {
      messages.push('metricName is required.');
      invalid = true;
    } else if (metricName.length > 120) {
      messages.push('metricName is longer than 120 characters.');
      invalid = true;
    }
    let value: number | null = null;
    if (!valueRaw) {
      messages.push('value is required.');
      invalid = true;
    } else {
      const cleaned = valueRaw.replace(/,/g, '').replace(/^\$/, '');
      const n = Number(cleaned);
      if (!Number.isFinite(n)) {
        messages.push(`value “${valueRaw}” is not a single number. Ranges, text and percentages with signs are not accepted.`);
        invalid = true;
      } else {
        value = n;
      }
    }
    if (!unit) {
      messages.push('unit is required.');
      invalid = true;
    }
    if (!periodLabel) {
      messages.push('periodLabel is required.');
      invalid = true;
    }
    let factType: FactType = 'external';
    if (rawType) {
      if ((IMPORT_FACT_TYPES as string[]).includes(rawType)) factType = rawType as FactType;
      else {
        messages.push(`factType “${rawType}” is not one of: ${IMPORT_FACT_TYPES.join(', ')}.`);
        invalid = true;
      }
    }
    const sourceId = rawSource || opts.defaultSourceId;
    if (!sourceIds.has(sourceId)) {
      messages.push(`sourceId “${sourceId}” is not in the source catalog.`);
      invalid = true;
    }
    if (notes.length > 240) {
      messages.push('notes is longer than 240 characters.');
      invalid = true;
    }

    const row: ImportPreviewRow = {
      line,
      metricId,
      metricName,
      value,
      valueRaw,
      unit,
      periodLabel,
      factType,
      sourceId,
      notes,
      status: invalid ? 'invalid' : 'valid',
      messages,
    };

    if (!invalid && value !== null) {
      const key = `${metricId}|${periodLabel.toLowerCase()}`;
      // 1. In-file duplicate or contradiction
      const earlier = seenInFile.get(key);
      if (earlier) {
        if (earlier.value !== null && Math.abs(earlier.value - value) < 1e-9) {
          row.status = 'duplicate';
          row.messages.push(`Duplicate of line ${earlier.line} in this file — skipped.`);
        } else {
          row.status = 'conflict';
          row.messages.push(`Contradicts line ${earlier.line} in this file (${earlier.valueRaw} vs ${valueRaw}) — not imported.`);
        }
      } else {
        // 2. Existing stored fact with the same metric and period
        const existing = opts.existingFacts.find((f) => f.metricId === metricId && f.periodLabel.toLowerCase() === periodLabel.toLowerCase());
        if (existing) {
          const existingNum = typeof existing.value === 'number' ? existing.value : null;
          if (existingNum !== null && Math.abs(existingNum - value) < 1e-9) {
            row.status = 'duplicate';
            row.messages.push(`Identical to stored fact ${existing.id}${existing.verification === 'verified' ? ' (verified public fact)' : ''} — skipped.`);
          } else {
            row.status = 'conflict';
            row.existing = { factId: existing.id, valueText: `${fmtExistingValue(existing.value)} ${existing.unit}`.trim(), sourceId: existing.sourceId, periodLabel: existing.periodLabel };
            row.messages.push(
              `Conflicts with stored fact ${existing.id} (${existing.periodLabel}: ${fmtExistingValue(existing.value)} ${existing.unit}, source ${existing.sourceId}). The prior value is preserved and this row will not be imported.`,
            );
          }
          seenInFile.set(key, row);
        } else {
          seenInFile.set(key, row);
        }
      }
    }

    rows.push(row);
  }

  const validCount = rows.filter((r) => r.status === 'valid').length;
  const duplicateCount = rows.filter((r) => r.status === 'duplicate').length;
  const conflictCount = rows.filter((r) => r.status === 'conflict').length;
  const invalidCount = rows.filter((r) => r.status === 'invalid').length;

  return {
    rows,
    validCount,
    duplicateCount,
    conflictCount,
    invalidCount,
    canImport: validCount > 0,
    fatal: null,
  };
}

export interface ImportCommitOptions {
  fileName: string;
  persona: PersonaId;
  nowIso: string;
  existingBatches: ImportedFactBatch[];
}

export interface ImportCommit {
  facts: FactRecord[];
  batch: ImportedFactBatch;
  sourceUpdates: SourceUpdate[];
}

/** Builds the records to commit. Only rows with status "valid" are imported; conflicts, duplicates and invalid rows are skipped. */
export function buildImportCommit(preview: ImportPreview, opts: ImportCommitOptions): ImportCommit | null {
  const valid = preview.rows.filter((r) => r.status === 'valid' && r.value !== null);
  if (valid.length === 0) return null;

  const maxSeq = opts.existingBatches.reduce((m, b) => {
    const n = Number(b.id.replace(/^batch-/, ''));
    return Number.isFinite(n) ? Math.max(m, n) : m;
  }, 0);
  const seq = maxSeq + 1;
  const batchId = `batch-${seq}`;

  const facts: FactRecord[] = valid.map((r, i) => {
    const src = sourceById(r.sourceId);
    return {
      id: `imp-${seq}-${i + 1}`,
      company: 'BP',
      metricId: r.metricId,
      metricName: r.metricName,
      value: r.value as number,
      unit: r.unit,
      periodLabel: r.periodLabel,
      publishedAt: opts.nowIso,
      retrievedAt: opts.nowIso,
      sourceId: r.sourceId,
      sourceUrl: src?.url ?? '',
      factType: r.factType,
      verification: 'needs_review',
      notes: r.notes ? `${r.notes} · manually imported from ${opts.fileName}` : `Manually imported from ${opts.fileName}`,
    };
  });

  const perSource = new Map<string, number>();
  for (const f of facts) perSource.set(f.sourceId, (perSource.get(f.sourceId) ?? 0) + 1);
  const sourceUpdates: SourceUpdate[] = [...perSource.entries()].map(([sourceId, count]) => ({
    sourceId,
    extractedFactsDelta: count,
    timestamp: opts.nowIso,
  }));

  const batch: ImportedFactBatch = {
    id: batchId,
    sourceId: perSource.size === 1 ? [...perSource.keys()][0] : 'multiple',
    fileName: opts.fileName,
    importedAt: opts.nowIso,
    importedBy: opts.persona,
    acceptedCount: facts.length,
    conflictCount: preview.conflictCount,
    factIds: facts.map((f) => f.id),
  };

  return { facts, batch, sourceUpdates };
}
