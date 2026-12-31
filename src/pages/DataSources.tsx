import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  Eye,
  FileDown,
  FileText,
  Info,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { SectionCard } from '@/components/SectionCard';
import { Badge, Button, Callout, EmptyState, ProvenanceBadge, SourceStatusBadge, type Tone } from '@/components/ui';
import { makeActivity } from '@/store/factories';
import { provenanceOfFact } from '@/domain/bpFacts';
import { factValueText } from '@/domain/factFormat';
import {
  IMPORT_COLUMNS,
  IMPORT_COLUMN_HELP,
  IMPORT_TEMPLATE_CSV,
  buildImportCommit,
  parseImportCsv,
  type ImportPreview,
  type ImportRowStatus,
} from '@/domain/import';
import { downloadTextFile, factsCsv, sourcesCsv } from '@/domain/export';
import { fmtDateTime, fmtNum } from '@/domain/format';
import { PROVENANCE_META, type FactRecord, type SourceRecord } from '@/types/models';

const CATEGORIES: Array<'all' | SourceRecord['category']> = ['all', 'BP primary', 'BP additional', 'External'];
const CATEGORY_LABEL: Record<'all' | SourceRecord['category'], string> = {
  all: 'All sources',
  'BP primary': 'BP primary',
  'BP additional': 'BP additional',
  External: 'External',
};

const STATUS_META: Record<ImportRowStatus, { label: string; tone: Tone }> = {
  valid: { label: 'Will import', tone: 'lime' },
  duplicate: { label: 'Duplicate', tone: 'muted' },
  conflict: { label: 'Conflict — blocked', tone: 'rose' },
  invalid: { label: 'Invalid', tone: 'amber' },
};

const VERIFICATION_META: Record<FactRecord['verification'], { label: string; tone: Tone }> = {
  verified: { label: 'Verified', tone: 'teal' },
  needs_review: { label: 'Needs review', tone: 'amber' },
  unverified: { label: 'Unverified', tone: 'muted' },
};

const FACTS_PAGE = 15;

function factDisplayValue(f: FactRecord): string {
  if (f.originalValue) return f.originalValue;
  return factValueText(f);
}

export default function DataSources() {
  const { state, dispatch, getMeta, toast, openEvidence } = useApp();

  const [category, setCategory] = useState<'all' | SourceRecord['category']>('all');
  const [factSource, setFactSource] = useState<string>('all');
  const [factSearch, setFactSearch] = useState('');
  const [factVerification, setFactVerification] = useState<'all' | FactRecord['verification']>('all');
  const [factPage, setFactPage] = useState(1);

  const [importSourceId, setImportSourceId] = useState<string>(state.sources.find((s) => s.hasSnapshot)?.id ?? state.sources[0]?.id ?? '');
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importPanelRef = useRef<HTMLDivElement | null>(null);

  const sources = useMemo(() => state.sources.filter((s) => category === 'all' || s.category === category), [state.sources, category]);

  const summary = useMemo(() => {
    const withSnapshot = state.sources.filter((s) => s.hasSnapshot).length;
    const needsReview = state.facts.filter((f) => f.verification !== 'verified').length;
    const latestRefresh = state.sources.reduce((max, s) => (s.lastSuccessfulRefresh > max ? s.lastSuccessfulRefresh : max), '');
    return { total: state.sources.length, withSnapshot, needsReview, latestRefresh };
  }, [state.sources, state.facts]);

  const refreshSource = (s: SourceRecord) => {
    const meta = getMeta();
    const ok = s.hasSnapshot;
    const activity = makeActivity(meta, state.activities, {
      type: 'source.refreshed',
      entityType: 'source',
      entityId: s.id,
      entityLabel: s.name,
      summary: ok
        ? `Refreshed “${s.name}” from the bundled verified snapshot. Prior stored values were preserved and the last successful refresh timestamp was updated.`
        : `Refresh attempted for “${s.name}” — no verified snapshot is available in this offline workspace. Prior state preserved; nothing was overwritten or invented.`,
    });
    dispatch({ type: 'source/refresh', sourceId: s.id, timestamp: meta.nowIso, ok, extractedFacts: ok ? s.extractedFacts : undefined, activity });
    if (ok) toast(`Refreshed “${s.name}” from the bundled snapshot. Prior values preserved.`, 'success');
    else toast(`Refresh failed for “${s.name}” — no verified snapshot is available. Prior state preserved.`, 'error');
  };

  const startImportFor = (s: SourceRecord) => {
    setImportSourceId(s.id);
    importPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`Import source set to “${s.name}”. Rows without a sourceId column will be attributed to it.`, 'info');
  };

  // ---------------- Facts explorer ----------------
  const filteredFacts = useMemo(() => {
    const q = factSearch.trim().toLowerCase();
    return state.facts.filter((f) => {
      if (factSource !== 'all' && f.sourceId !== factSource) return false;
      if (factVerification !== 'all' && f.verification !== factVerification) return false;
      if (q) {
        const hay = `${f.metricId} ${f.metricName} ${f.periodLabel} ${f.sourceId} ${f.unit}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state.facts, factSource, factVerification, factSearch]);

  const factPageCount = Math.max(1, Math.ceil(filteredFacts.length / FACTS_PAGE));
  const factSafePage = Math.min(factPage, factPageCount);
  const factStart = (factSafePage - 1) * FACTS_PAGE;
  const factRows = filteredFacts.slice(factStart, factStart + FACTS_PAGE);

  // ---------------- Import preview ----------------
  const preview: ImportPreview | null = useMemo(() => {
    if (!importText.trim()) return null;
    return parseImportCsv(importText, { defaultSourceId: importSourceId, sources: state.sources, existingFacts: state.facts });
  }, [importText, importSourceId, state.sources, state.facts]);

  const onFileChosen = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv' && file.type !== 'text/plain') {
      toast('Choose a .csv file. Other file types are not accepted for fact imports.', 'error');
      return;
    }
    if (file.size > 200_000) {
      toast('That file is larger than 200 KB. Import smaller batches of facts.', 'error');
      return;
    }
    try {
      const text = await file.text();
      setImportText(text);
      setImportFileName(file.name);
      toast(`Loaded ${file.name}. Review the validation preview before importing.`, 'info');
    } catch {
      toast('Could not read that file.', 'error');
    }
  };

  const loadTemplate = () => {
    setImportText(IMPORT_TEMPLATE_CSV);
    setImportFileName('template-pasted.csv');
  };

  const commitImport = () => {
    if (!preview) return;
    const meta = getMeta();
    const fileName = importFileName || 'pasted-rows.csv';
    const commit = buildImportCommit(preview, { fileName, persona: meta.persona, nowIso: meta.nowIso, existingBatches: state.importBatches });
    if (!commit) {
      toast('No valid rows to import. Fix invalid rows or remove conflicts first.', 'warning');
      return;
    }
    const sourceIdSet = new Set(commit.facts.map((f) => f.sourceId));
    const label = sourceIdSet.size === 1 ? state.sources.find((s) => s.id === [...sourceIdSet][0])?.name ?? 'Data source' : `${sourceIdSet.size} sources`;
    const skipped = preview.conflictCount + preview.duplicateCount + preview.invalidCount;
    const activity = makeActivity(meta, state.activities, {
      type: 'source.imported',
      entityType: 'source',
      entityId: commit.batch.sourceId,
      entityLabel: label,
      summary: `Imported ${commit.facts.length} fact${commit.facts.length === 1 ? '' : 's'} from ${fileName} into ${commit.batch.id}. ${preview.conflictCount} conflict${preview.conflictCount === 1 ? '' : 's'} blocked (prior values preserved), ${skipped} row${skipped === 1 ? '' : 's'} skipped in total.`,
    });
    dispatch({ type: 'facts/import', facts: commit.facts, batch: commit.batch, activity, sourceUpdates: commit.sourceUpdates });
    toast(
      `Imported ${commit.facts.length} fact${commit.facts.length === 1 ? '' : 's'} (${commit.batch.id}).${preview.conflictCount > 0 ? ` ${preview.conflictCount} conflict${preview.conflictCount === 1 ? '' : 's'} were not imported; prior values preserved.` : ''}`,
      'success',
    );
    setImportText('');
    setImportFileName('');
  };

  const exportFacts = () => {
    const filename = `edi-facts-${new Date().toISOString().slice(0, 10)}.csv`;
    downloadTextFile(filename, factsCsv(state.facts), 'text/csv');
    toast(`Exported ${state.facts.length} facts to ${filename}.`, 'success');
  };

  const exportSources = () => {
    const filename = `edi-sources-${new Date().toISOString().slice(0, 10)}.csv`;
    downloadTextFile(filename, sourcesCsv(state.sources), 'text/csv');
    toast(`Exported ${state.sources.length} sources to ${filename}.`, 'success');
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <p className="kicker">Data foundation</p>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-ink">Data Sources</h1>
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
            Provenance for every figure in the workspace: the bundled public-disclosure snapshot, the status of each adjacent source, validated manual fact imports and the full facts explorer. Nothing is fetched from the network and no value is ever overwritten silently.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Download size={13} />} onClick={exportFacts}>
            Export facts CSV
          </Button>
          <Button variant="secondary" size="sm" icon={<Download size={13} />} onClick={exportSources}>
            Export sources CSV
          </Button>
        </div>
      </header>

      <Callout tone="sky" icon={<ShieldCheck size={15} />} title="Offline verified snapshot — no live feed">
        This prototype runs on a dated snapshot of public BP disclosures bundled with the application (snapshot date 28 December 2026). “Refresh” re-reads the verified snapshot and preserves prior stored values; sources without a verified snapshot report a failed refresh rather than inventing data. External market feeds are not connected and no market prices are synthesized.
      </Callout>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Sources in catalog</p>
          <p className="tnum mt-1 text-[22px] font-semibold text-ink">{summary.total}</p>
          <p className="mt-0.5 text-[11.5px] text-muted">{summary.withSnapshot} with a verified local snapshot · {summary.total - summary.withSnapshot} unavailable</p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Facts in workspace</p>
          <p className="tnum mt-1 text-[22px] font-semibold text-ink">{state.facts.length}</p>
          <p className="mt-0.5 text-[11.5px] text-muted">{state.facts.length - state.importedFacts.length} from the verified snapshot · {state.importedFacts.length} manually imported</p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Needs review</p>
          <p className="tnum mt-1 text-[22px] font-semibold text-ink">{summary.needsReview}</p>
          <p className="mt-0.5 text-[11.5px] text-muted">Imported facts are unverified until checked against the original document.</p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Latest successful refresh</p>
          <p className="tnum mt-1 text-[15px] font-semibold leading-snug text-ink">{summary.latestRefresh ? fmtDateTime(summary.latestRefresh) : '—'}</p>
          <p className="mt-0.5 text-[11.5px] text-muted">{state.importBatches.length} manual import batch{state.importBatches.length === 1 ? '' : 'es'} recorded</p>
        </div>
      </div>

      {/* Source catalog */}
      <SectionCard
        title="Source catalog"
        subtitle="Each source lists its coverage, update lag, access terms and snapshot status. Refreshing a snapshot source updates its timestamp only — stored facts are never altered."
        action={
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filter sources by category">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                role="tab"
                aria-selected={category === c}
                onClick={() => setCategory(c)}
                className={clsx(
                  'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime/60',
                  category === c ? 'border-lime/60 bg-lime/15 text-ink' : 'border-line bg-panel2/40 text-muted hover:text-ink',
                )}
              >
                {CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
        }
      >
        <div className="grid gap-3 xl:grid-cols-2">
          {sources.map((s) => (
            <SourceCard key={s.id} source={s} onRefresh={() => refreshSource(s)} onEvidence={() => openEvidence({ sourceId: s.id })} onImport={() => startImportFor(s)} />
          ))}
        </div>
      </SectionCard>

      {/* Import */}
      <div ref={importPanelRef} className="scroll-mt-20">
        <SectionCard
          title="Import facts (validated, non-destructive)"
          subtitle="Paste CSV rows or choose a .csv file. Every row is validated against the stored facts before anything is written. Conflicts are blocked, never overwritten."
          action={<Badge tone="amber">IMPORTS ARE MARKED “NEEDS REVIEW”</Badge>}
        >
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-2.5">
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="imp-source" className="label">
                    Default source for rows without sourceId
                  </label>
                  <select id="imp-source" className="input" value={importSourceId} onChange={(e) => setImportSourceId(e.target.value)}>
                    {state.sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="label">CSV file or template</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <input ref={fileInputRef} id="imp-file" type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={onFileChosen} />
                    <Button variant="secondary" size="sm" icon={<Upload size={13} />} onClick={() => fileInputRef.current?.click()}>
                      Choose .csv file
                    </Button>
                    <Button variant="ghost" size="sm" icon={<FileDown size={13} />} onClick={loadTemplate}>
                      Load template
                    </Button>
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label htmlFor="imp-text" className="label !mb-0">
                    CSV rows {importFileName ? <span className="font-normal normal-case text-faint">· {importFileName}</span> : null}
                  </label>
                  {importText ? (
                    <button
                      type="button"
                      className="text-[11px] font-medium text-muted hover:text-ink"
                      onClick={() => {
                        setImportText('');
                        setImportFileName('');
                      }}
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
                <textarea
                  id="imp-text"
                  className="input h-[168px] resize-y font-mono text-[11.5px] leading-relaxed"
                  spellCheck={false}
                  placeholder={`${IMPORT_COLUMNS.join(',')}\n…paste or load the template…`}
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    setImportFileName('');
                  }}
                  aria-describedby="imp-help"
                />
                <p id="imp-help" className="mt-1 text-[11px] leading-snug text-faint">
                  Header row required. Quoted fields, commas inside quotes and Windows or Unix line endings are supported.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" icon={<Upload size={13} />} onClick={commitImport} disabled={!preview || !preview.canImport}>
                  Import {preview?.validCount ?? 0} valid row{preview?.validCount === 1 ? '' : 's'}
                </Button>
                {preview && preview.conflictCount > 0 ? (
                  <span className="text-[11.5px] text-rose">
                    {preview.conflictCount} conflict{preview.conflictCount === 1 ? '' : 's'} will be blocked — prior values preserved
                  </span>
                ) : null}
              </div>

              <details className="rounded-lg border border-line bg-panel2/30 px-3 py-2 text-[11.5px] text-muted">
                <summary className="cursor-pointer font-medium text-ink/90">Column reference</summary>
                <ul className="mt-1.5 space-y-1">
                  {IMPORT_COLUMN_HELP.map((c) => (
                    <li key={c.name}>
                      <span className="tnum font-semibold text-ink">{c.name}</span>{' '}
                      <span className={c.required ? 'text-amber' : 'text-faint'}>({c.required ? 'required' : 'optional'})</span> — {c.help}
                    </li>
                  ))}
                </ul>
              </details>
            </div>

            <div className="min-w-0">
              <p className="label">Validation preview</p>
              {!preview ? (
                <div className="flex h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-line bg-panel2/20 px-4 text-center">
                  <FileText size={18} className="text-faint" />
                  <p className="mt-2 text-[12.5px] font-medium text-ink/90">Nothing to validate yet</p>
                  <p className="mt-1 max-w-sm text-[11.5px] leading-relaxed text-muted">
                    Choose a CSV file, paste rows or load the template. Each row will be checked for required fields, valid numbers, duplicates and conflicts with stored facts.
                  </p>
                </div>
              ) : preview.fatal ? (
                <Callout tone="rose" icon={<XCircle size={14} />} title="Import cannot be validated">
                  {preview.fatal}
                </Callout>
              ) : (
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="lime">{preview.validCount} valid</Badge>
                    <Badge tone="rose">{preview.conflictCount} conflict{preview.conflictCount === 1 ? '' : 's'}</Badge>
                    <Badge tone="muted">{preview.duplicateCount} duplicate{preview.duplicateCount === 1 ? '' : 's'}</Badge>
                    <Badge tone="amber">{preview.invalidCount} invalid</Badge>
                  </div>
                  <div className="mt-2 max-h-[300px] overflow-auto rounded-lg border border-line">
                    <table className="table-base w-full min-w-[620px] text-left text-[11.5px]">
                      <thead className="sticky top-0 z-10 bg-panel2">
                        <tr>
                          <th scope="col" className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-faint">Line</th>
                          <th scope="col" className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-faint">Metric · period</th>
                          <th scope="col" className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-faint">Value</th>
                          <th scope="col" className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-faint">Status &amp; messages</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((r) => {
                          const meta = STATUS_META[r.status];
                          return (
                            <tr
                              key={r.line}
                              className={clsx(
                                'border-t border-line align-top',
                                r.status === 'conflict' && 'bg-rose/[0.06]',
                                r.status === 'invalid' && 'bg-amber/[0.05]',
                                r.status === 'valid' && 'bg-lime/[0.04]',
                              )}
                            >
                              <td className="tnum px-2 py-1.5 text-faint">{r.line}</td>
                              <td className="px-2 py-1.5">
                                <p className="font-medium text-ink">{r.metricName || <span className="text-rose">Missing name</span>}</p>
                                <p className="tnum text-[10.5px] text-faint">
                                  {r.metricId || '—'} · {r.periodLabel || '—'} · {r.sourceId || '—'}
                                </p>
                              </td>
                              <td className="tnum px-2 py-1.5 text-ink">
                                {r.valueRaw || '—'} <span className="text-faint">{r.unit}</span>
                                {r.existing ? (
                                  <p className="mt-0.5 text-[10.5px] text-rose">
                                    Stored: {r.existing.valueText} ({r.existing.factId})
                                  </p>
                                ) : null}
                              </td>
                              <td className="px-2 py-1.5">
                                <Badge tone={meta.tone}>{meta.label}</Badge>
                                {r.messages.length > 0 ? (
                                  <ul className="mt-1 space-y-0.5 text-[10.5px] leading-snug text-muted">
                                    {r.messages.map((m, i) => (
                                      <li key={i}>{m}</li>
                                    ))}
                                  </ul>
                                ) : null}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-faint">
                    Only rows marked “Will import” are written. Duplicates are skipped because an identical value is already stored. Conflicts keep the stored value and are reported in the batch history below.
                  </p>
                </div>
              )}
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Import history */}
      <SectionCard
        title="Import history"
        subtitle="Each committed batch records how many rows were accepted and how many conflicts were blocked."
        action={<Badge tone="muted">{state.importBatches.length} BATCH{state.importBatches.length === 1 ? '' : 'ES'}</Badge>}
        bodyClassName="-mx-4 -mb-4"
      >
        {state.importBatches.length === 0 ? (
          <div className="px-4 pb-4">
            <EmptyState
              icon={<Database size={18} />}
              title="No manual imports yet"
              body="Validated imports will be listed here with their file name, source, author and conflict count."
              className="py-6"
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base w-full min-w-[720px] text-left">
              <thead>
                <tr>
                  {['Batch', 'File', 'Source', 'Imported at', 'By', 'Accepted', 'Conflicts blocked'].map((h) => (
                    <th key={h} scope="col" className="whitespace-nowrap px-4 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint first:pl-4">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {state.importBatches.map((b) => (
                  <tr key={b.id} className="border-t border-line align-top">
                    <td className="tnum whitespace-nowrap px-4 py-2 text-[12px] font-medium text-ink">{b.id}</td>
                    <td className="px-3 py-2 text-[12px] text-ink/90">{b.fileName}</td>
                    <td className="px-3 py-2 text-[12px] text-muted">
                      {state.sources.find((s) => s.id === b.sourceId)?.name ?? (b.sourceId === 'multiple' ? 'Multiple sources' : b.sourceId)}
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-2 text-[12px] text-muted">{fmtDateTime(b.importedAt)}</td>
                    <td className="px-3 py-2 text-[12px] text-muted capitalize">{b.importedBy.replace('-', ' ')}</td>
                    <td className="tnum px-3 py-2 text-[12px] font-medium text-teal">{b.acceptedCount}</td>
                    <td className={clsx('tnum px-3 py-2 text-[12px] font-medium', b.conflictCount > 0 ? 'text-rose' : 'text-faint')}>{b.conflictCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Facts explorer */}
      <SectionCard
        title="Facts explorer"
        subtitle="Every stored fact with its period, unit, provenance class, verification state and source. Imported facts appear alongside verified public facts but are clearly marked “Needs review”."
        action={<Badge tone="muted">{filteredFacts.length} OF {state.facts.length} FACTS</Badge>}
        bodyClassName="-mx-4 -mb-4"
      >
        <div className="grid gap-2.5 px-4 pb-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
          <div>
            <label htmlFor="fact-search" className="label">
              Search facts
            </label>
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <input
                id="fact-search"
                type="search"
                className="input pl-8"
                placeholder="Metric, period, source…"
                value={factSearch}
                onChange={(e) => {
                  setFactSearch(e.target.value);
                  setFactPage(1);
                }}
              />
            </div>
          </div>
          <div>
            <label htmlFor="fact-source" className="label">
              Source
            </label>
            <select
              id="fact-source"
              className="input"
              value={factSource}
              onChange={(e) => {
                setFactSource(e.target.value);
                setFactPage(1);
              }}
            >
              <option value="all">All sources</option>
              {state.sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="fact-verification" className="label">
              Verification
            </label>
            <select
              id="fact-verification"
              className="input"
              value={factVerification}
              onChange={(e) => {
                setFactVerification(e.target.value as 'all' | FactRecord['verification']);
                setFactPage(1);
              }}
            >
              <option value="all">All states</option>
              <option value="verified">Verified</option>
              <option value="needs_review">Needs review</option>
              <option value="unverified">Unverified</option>
            </select>
          </div>
        </div>

        {factRows.length === 0 ? (
          <div className="px-4 pb-4">
            <EmptyState
              icon={<Search size={18} />}
              title="No facts match these filters"
              body="Try a different search term, source or verification state."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setFactSearch('');
                    setFactSource('all');
                    setFactVerification('all');
                    setFactPage(1);
                  }}
                >
                  Reset filters
                </Button>
              }
              className="py-6"
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base w-full min-w-[900px] text-left">
              <thead>
                <tr>
                  {['Metric', 'Period', 'Value', 'Provenance', 'Verification', 'Source', 'Retrieved', ''].map((h, i) => (
                    <th key={i} scope="col" className="whitespace-nowrap px-3 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint first:pl-4 last:pr-4">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {factRows.map((f) => {
                  const prov = provenanceOfFact(f);
                  const ver = VERIFICATION_META[f.verification];
                  return (
                    <tr key={f.id} className="border-t border-line align-top">
                      <td className="max-w-[260px] px-3 py-2.5 pl-4">
                        <p className="text-[12.5px] font-medium leading-snug text-ink">{f.metricName}</p>
                        <p className="tnum mt-0.5 text-[10.5px] text-faint">
                          {f.metricId} · {f.id}
                        </p>
                        {f.notes ? <p className="mt-0.5 text-[10.5px] leading-snug text-muted">{f.notes}</p> : null}
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-[12px] text-muted">{f.periodLabel}</td>
                      <td className="px-3 py-2.5">
                        <p className="tnum text-[12.5px] font-medium text-ink">{factDisplayValue(f)}</p>
                        {f.originalValue ? (
                          <p className="tnum text-[10.5px] text-faint">
                            {typeof f.value === 'number' ? fmtNum(f.value, Number.isInteger(f.value) ? 0 : 2) : ''} {f.unit}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <ProvenanceBadge kind={prov} />
                        <p className="mt-1 text-[10px] uppercase tracking-wide text-faint">{f.factType}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={ver.tone}>{ver.label}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <p className="text-[12px] text-ink/90">{state.sources.find((s) => s.id === f.sourceId)?.name ?? f.sourceId}</p>
                        <p className="tnum text-[10.5px] text-faint">
                          {f.sourceId} · pub. {f.publishedAt.slice(0, 10)}
                        </p>
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-2.5 text-[11.5px] text-muted">{f.retrievedAt.slice(0, 10)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 pr-4">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Eye size={13} />}
                          onClick={() => openEvidence({ sourceId: f.sourceId, section: f.metricName, period: f.periodLabel })}
                          aria-label={`Open evidence for ${f.metricName}, ${f.periodLabel}`}
                        >
                          Evidence
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {filteredFacts.length > 0 ? (
          <div className="flex flex-col items-start justify-between gap-2 border-t border-line px-4 py-2.5 sm:flex-row sm:items-center">
            <p className="tnum text-[11.5px] text-faint">
              Showing {factStart + 1}–{Math.min(factStart + FACTS_PAGE, filteredFacts.length)} of {filteredFacts.length}
            </p>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" icon={<ChevronLeft size={13} />} onClick={() => setFactPage(Math.max(1, factSafePage - 1))} disabled={factSafePage <= 1}>
                Prev
              </Button>
              <span className="tnum px-1 text-[11.5px] text-muted">
                Page {factSafePage} of {factPageCount}
              </span>
              <Button variant="ghost" size="sm" onClick={() => setFactPage(Math.min(factPageCount, factSafePage + 1))} disabled={factSafePage >= factPageCount}>
                Next <ChevronRight size={13} />
              </Button>
            </div>
          </div>
        ) : null}
      </SectionCard>

      {/* Provenance legend */}
      <SectionCard title="Provenance labels" subtitle="Every displayed number in EDI carries one of these labels so disclosed facts are never confused with model output or synthetic demo data.">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {(Object.keys(PROVENANCE_META) as Array<keyof typeof PROVENANCE_META>).map((k) => {
            const meta = PROVENANCE_META[k];
            return (
              <div key={k} className="rounded-xl border border-line bg-panel2/40 p-3">
                <ProvenanceBadge kind={k} />
                <p className="mt-1.5 text-[12px] font-semibold text-ink">{meta.label}</p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{meta.description}</p>
              </div>
            );
          })}
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-faint">
          <Info size={12} className="mt-0.5 shrink-0" />
          Manually imported facts are always stored with verification state “Needs review” and displayed with their chosen fact type. They never replace an existing fact with the same metric and period, and they never alter verified public facts.
        </p>
      </SectionCard>
    </div>
  );
}

function SourceCard({
  source: s,
  onRefresh,
  onEvidence,
  onImport,
}: {
  source: SourceRecord;
  onRefresh: () => void;
  onEvidence: () => void;
  onImport: () => void;
}) {
  return (
    <article className="flex min-w-0 flex-col rounded-xl border border-line bg-panel2/35 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13.5px] font-semibold leading-snug text-ink">{s.name}</h3>
          <p className="tnum mt-0.5 text-[10.5px] text-faint">
            {s.id} · {s.category} · {s.type}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <SourceStatusBadge status={s.status} />
        </div>
      </div>

      <p className="mt-2 text-[12px] leading-relaxed text-muted">{s.datasetTitle}</p>
      <p className="mt-1 text-[11.5px] leading-relaxed text-faint">{s.coverageLimitations}</p>

      <dl className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-1 text-[11.5px] sm:grid-cols-2">
        <MetaRow k="Owner" v={s.owner} />
        <MetaRow k="Update frequency" v={s.updateFrequency} />
        <MetaRow k="Reporting lag" v={s.reportingLag} />
        <MetaRow k="Last publication" v={s.lastPublication} />
        <MetaRow k="Last successful refresh" v={fmtDateTime(s.lastSuccessfulRefresh)} />
        <MetaRow k="Access" v={s.accessRequirements} />
        <MetaRow k="License" v={s.licenseTerms} />
        <MetaRow k="Snapshot" v={`${s.indexedDocuments} docs · ${s.extractedFacts} facts extracted`} />
      </dl>

      {s.availableMetrics.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1">
          {s.availableMetrics.slice(0, 5).map((m) => (
            <span key={m} className="rounded-full border border-line bg-panel px-2 py-0.5 text-[10.5px] text-muted">
              {m}
            </span>
          ))}
          {s.availableMetrics.length > 5 ? <span className="px-1 py-0.5 text-[10.5px] text-faint">+{s.availableMetrics.length - 5} more</span> : null}
        </div>
      ) : null}

      {s.snapshotNote ? (
        <p className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-line bg-panel/60 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
          {s.hasSnapshot ? <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-teal" /> : <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber" />}
          <span>{s.snapshotNote}</span>
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2 pt-0.5">
        <Button
          variant={s.hasSnapshot ? 'secondary' : 'ghost'}
          size="sm"
          icon={<RefreshCw size={13} />}
          onClick={onRefresh}
          title={s.hasSnapshot ? 'Re-read the bundled verified snapshot. Stored facts are not modified.' : 'Attempt refresh — no verified snapshot is available offline.'}
        >
          {s.hasSnapshot ? 'Refresh snapshot' : 'Attempt refresh'}
        </Button>
        <Button variant="ghost" size="sm" icon={<Eye size={13} />} onClick={onEvidence}>
          Evidence
        </Button>
        <Button variant="ghost" size="sm" icon={<Upload size={13} />} onClick={onImport}>
          Import to this source
        </Button>
      </div>
    </article>
  );
}

function MetaRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-faint">{k}</dt>
      <dd className="break-words text-[11.5px] leading-snug text-ink/90">{v}</dd>
    </div>
  );
}
