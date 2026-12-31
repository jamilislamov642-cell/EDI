import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity as ActivityIcon, ChevronLeft, ChevronRight, Download, Filter, History, Search, X } from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { SectionCard } from '@/components/SectionCard';
import { Badge, Button, EmptyState, type Tone } from '@/components/ui';
import { PERSONA_META, PERSONA_ORDER } from '@/components/nav';
import { activityCsv, downloadTextFile } from '@/domain/export';
import { fmtDateTime, fmtRelativeTime } from '@/domain/format';
import type { ActivityEntry, ActivityType, EntityType, PersonaId } from '@/types/models';

const TYPE_LABEL: Record<ActivityType, string> = {
  'project.created': 'Project created',
  'project.updated': 'Project updated',
  'project.duplicated': 'Project duplicated',
  'scenario.created': 'Scenario created',
  'scenario.edited': 'Scenario edited',
  'scenario.saved': 'Scenario saved',
  'scenario.compared': 'Scenarios compared',
  'scenario.deleted': 'Scenario deleted',
  'decision.created': 'Decision created',
  'decision.submitted': 'Submitted for review',
  'decision.reviewed': 'Decision reviewed',
  'decision.approved': 'Approved for further assessment',
  'decision.changes_requested': 'Changes requested',
  'decision.archived': 'Decision archived',
  'decision.note': 'Review note added',
  'report.generated': 'Report generated',
  'source.refreshed': 'Source refreshed',
  'source.imported': 'Facts imported',
  'workspace.reset': 'Workspace reset',
};

const TYPE_ORDER = Object.keys(TYPE_LABEL) as ActivityType[];

const CATEGORY_TONE: Record<EntityType, Tone> = {
  project: 'sky',
  scenario: 'violet',
  decision: 'lime',
  report: 'teal',
  source: 'amber',
  workspace: 'muted',
};

const ENTITY_LABEL: Record<EntityType, string> = {
  project: 'Project',
  scenario: 'Scenario',
  decision: 'Decision',
  report: 'Report',
  source: 'Data source',
  workspace: 'Workspace',
};

type DateRange = 'all' | '24h' | '7d' | '30d';

const RANGE_LABEL: Record<DateRange, string> = {
  all: 'All dates',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
};

const PAGE_SIZE = 12;

function entityLink(a: ActivityEntry, exists: { projects: Set<string>; scenarios: Set<string>; decisions: Set<string> }): string | null {
  switch (a.entityType) {
    case 'project':
      return exists.projects.has(a.entityId) ? `/portfolio/${a.entityId}` : null;
    case 'scenario':
      return exists.scenarios.has(a.entityId) ? `/scenario-lab/${a.entityId}` : null;
    case 'decision':
      return exists.decisions.has(a.entityId) ? `/decisions/${a.entityId}` : null;
    case 'report':
      return '/reports';
    case 'source':
      return '/sources';
    default:
      return null;
  }
}

export default function Activity() {
  const { state, toast } = useApp();
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ActivityType>('all');
  const [entityFilter, setEntityFilter] = useState('all');
  const [personaFilter, setPersonaFilter] = useState<'all' | PersonaId>('all');
  const [range, setRange] = useState<DateRange>('all');
  const [page, setPage] = useState(1);

  const sorted = useMemo(() => [...state.activities].sort((a, b) => b.timestamp.localeCompare(a.timestamp)), [state.activities]);

  const entityOptions = useMemo(() => {
    const seen = new Map<string, { key: string; label: string; type: EntityType }>();
    for (const a of sorted) {
      const key = `${a.entityType}:${a.entityId}`;
      if (!seen.has(key)) seen.set(key, { key, label: `${ENTITY_LABEL[a.entityType]} · ${a.entityLabel}`, type: a.entityType });
    }
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [sorted]);

  const typeOptions = useMemo(() => {
    const present = new Set(sorted.map((a) => a.type));
    return TYPE_ORDER.filter((t) => present.has(t));
  }, [sorted]);

  const exists = useMemo(
    () => ({
      projects: new Set(state.projects.map((p) => p.id)),
      scenarios: new Set(state.scenarios.map((s) => s.id)),
      decisions: new Set(state.decisions.map((d) => d.id)),
    }),
    [state.projects, state.scenarios, state.decisions],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const cutoff = range === 'all' ? null : Date.now() - (range === '24h' ? 1 : range === '7d' ? 7 : 30) * 24 * 60 * 60 * 1000;
    return sorted.filter((a) => {
      if (typeFilter !== 'all' && a.type !== typeFilter) return false;
      if (entityFilter !== 'all' && `${a.entityType}:${a.entityId}` !== entityFilter) return false;
      if (personaFilter !== 'all' && a.persona !== personaFilter) return false;
      if (cutoff !== null) {
        const t = new Date(a.timestamp).getTime();
        if (Number.isNaN(t) || t < cutoff) return false;
      }
      if (q) {
        const hay = `${a.summary} ${a.entityLabel} ${a.type} ${TYPE_LABEL[a.type]} ${a.persona} ${a.entityId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sorted, query, typeFilter, entityFilter, personaFilter, range]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * PAGE_SIZE;
  const rows = filtered.slice(start, start + PAGE_SIZE);

  const activeFilters = (typeFilter !== 'all' ? 1 : 0) + (entityFilter !== 'all' ? 1 : 0) + (personaFilter !== 'all' ? 1 : 0) + (range !== 'all' ? 1 : 0) + (query.trim() ? 1 : 0);

  const clearFilters = () => {
    setQuery('');
    setTypeFilter('all');
    setEntityFilter('all');
    setPersonaFilter('all');
    setRange('all');
    setPage(1);
  };

  const exportCsv = () => {
    const filename = `edi-activity-${new Date().toISOString().slice(0, 10)}.csv`;
    downloadTextFile(filename, activityCsv(filtered), 'text/csv');
    toast(`Exported ${filtered.length} activit${filtered.length === 1 ? 'y' : 'ies'} to ${filename}.`, 'success');
  };

  const counts = useMemo(() => {
    const byCat = new Map<EntityType, number>();
    for (const a of sorted) byCat.set(a.entityType, (byCat.get(a.entityType) ?? 0) + 1);
    return byCat;
  }, [sorted]);

  const latest = sorted[0];
  const personaCounts = useMemo(() => {
    const m = new Map<PersonaId, number>();
    for (const a of sorted) m.set(a.persona, (m.get(a.persona) ?? 0) + 1);
    return m;
  }, [sorted]);

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <p className="kicker">Workspace history</p>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-ink">Activity</h1>
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
            A chronological audit trail of every action recorded in this workspace — project and scenario edits, decision workflow steps, reports generated and data-source activity. Stored locally in this browser only.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Download size={13} />} onClick={exportCsv} disabled={filtered.length === 0}>
            Export CSV ({filtered.length})
          </Button>
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Total recorded events</p>
          <p className="tnum mt-1 text-[22px] font-semibold text-ink">{sorted.length}</p>
          <p className="mt-0.5 text-[11.5px] text-muted">
            {latest ? (
              <>
                Latest {fmtRelativeTime(latest.timestamp)} · {TYPE_LABEL[latest.type]}
              </>
            ) : (
              'No activity yet'
            )}
          </p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">By category</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {(['project', 'scenario', 'decision', 'report', 'source'] as EntityType[]).map((c) => (
              <Badge key={c} tone={CATEGORY_TONE[c]}>
                {ENTITY_LABEL[c]} {counts.get(c) ?? 0}
              </Badge>
            ))}
          </div>
          <p className="mt-1.5 text-[11.5px] text-muted">Counts cover the full history, not the filtered view.</p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">By persona</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {PERSONA_ORDER.map((p) => (
              <Badge key={p} tone="muted">
                {PERSONA_META[p].label} {personaCounts.get(p) ?? 0}
              </Badge>
            ))}
          </div>
          <p className="mt-1.5 text-[11.5px] text-muted">Persona recorded at the time of each event.</p>
        </div>
        <div className="card p-3.5">
          <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Decisions &amp; reports</p>
          <p className="tnum mt-1 text-[22px] font-semibold text-ink">
            {counts.get('decision') ?? 0} <span className="text-[13px] font-normal text-muted">decision events</span>
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted">
            {counts.get('report') ?? 0} report{(counts.get('report') ?? 0) === 1 ? '' : 's'} generated · {counts.get('source') ?? 0} data-source events
          </p>
        </div>
      </div>

      <SectionCard
        title="Filters"
        subtitle="Narrow the history by keyword, event type, entity, persona or date."
        action={
          activeFilters > 0 ? (
            <Button variant="ghost" size="sm" icon={<X size={12} />} onClick={clearFilters}>
              Clear {activeFilters} filter{activeFilters === 1 ? '' : 's'}
            </Button>
          ) : (
            <Badge tone="muted">
              <Filter size={11} /> NO FILTERS
            </Badge>
          )
        }
      >
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
          <div className="sm:col-span-2 xl:col-span-1">
            <label htmlFor="act-search" className="label">
              Search
            </label>
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <input
                id="act-search"
                type="search"
                className="input pl-8"
                placeholder="Summary, entity, ID…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
          <div>
            <label htmlFor="act-type" className="label">
              Event type
            </label>
            <select
              id="act-type"
              className="input"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as 'all' | ActivityType);
                setPage(1);
              }}
            >
              <option value="all">All event types</option>
              {typeOptions.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="act-entity" className="label">
              Entity
            </label>
            <select
              id="act-entity"
              className="input"
              value={entityFilter}
              onChange={(e) => {
                setEntityFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All entities</option>
              {entityOptions.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="act-persona" className="label">
              Persona
            </label>
            <select
              id="act-persona"
              className="input"
              value={personaFilter}
              onChange={(e) => {
                setPersonaFilter(e.target.value as 'all' | PersonaId);
                setPage(1);
              }}
            >
              <option value="all">All personas</option>
              {PERSONA_ORDER.map((p) => (
                <option key={p} value={p}>
                  {PERSONA_META[p].label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="act-range" className="label">
              Date range
            </label>
            <select
              id="act-range"
              className="input"
              value={range}
              onChange={(e) => {
                setRange(e.target.value as DateRange);
                setPage(1);
              }}
            >
              {(Object.keys(RANGE_LABEL) as DateRange[]).map((r) => (
                <option key={r} value={r}>
                  {RANGE_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Recorded activity"
        subtitle={
          filtered.length === sorted.length
            ? `Showing all ${sorted.length} events, newest first.`
            : `${filtered.length} of ${sorted.length} events match the current filters, newest first.`
        }
        action={<Badge tone="muted">{filtered.length} MATCH{filtered.length === 1 ? '' : 'ES'}</Badge>}
        bodyClassName="-mx-4 -mb-4"
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={<History size={18} />}
            title={sorted.length === 0 ? 'No activity recorded yet' : 'No events match these filters'}
            body={
              sorted.length === 0
                ? 'Actions you take in the workspace — editing a scenario, reviewing a decision, generating a report — will appear here.'
                : 'Try clearing a filter or widening the date range. The full history is still available.'
            }
            action={
              activeFilters > 0 ? (
                <Button variant="secondary" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
            className="pb-8"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base w-full min-w-[820px] text-left">
              <thead>
                <tr>
                  <th scope="col" className="whitespace-nowrap px-4 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                    When
                  </th>
                  <th scope="col" className="px-3 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                    Event
                  </th>
                  <th scope="col" className="px-3 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                    Entity
                  </th>
                  <th scope="col" className="px-3 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                    Summary
                  </th>
                  <th scope="col" className="px-4 py-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                    Persona
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const href = entityLink(a, exists);
                  return (
                    <tr key={a.id} className="border-t border-line align-top">
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <p className="tnum text-[12px] font-medium text-ink">{fmtDateTime(a.timestamp)}</p>
                        <p className="text-[10.5px] text-faint">{fmtRelativeTime(a.timestamp)}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={CATEGORY_TONE[a.entityType]}>{TYPE_LABEL[a.type] ?? a.type}</Badge>
                      </td>
                      <td className="max-w-[210px] px-3 py-2.5">
                        <p className="text-[10.5px] uppercase tracking-wide text-faint">{ENTITY_LABEL[a.entityType]}</p>
                        {href ? (
                          <Link to={href} className="line-clamp-2 text-[12.5px] font-medium text-sky hover:underline">
                            {a.entityLabel}
                          </Link>
                        ) : (
                          <span className="line-clamp-2 text-[12.5px] font-medium text-ink/90" title="This entity is no longer in the workspace">
                            {a.entityLabel}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="text-[12.5px] leading-snug text-ink/90">{a.summary}</p>
                        <p className="tnum mt-0.5 text-[10px] text-faint">{a.id}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-[12px] text-muted">{PERSONA_META[a.persona]?.label ?? a.persona}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {filtered.length > 0 ? (
          <div className="flex flex-col items-start justify-between gap-2 border-t border-line px-4 py-2.5 sm:flex-row sm:items-center">
            <p className="tnum text-[11.5px] text-faint">
              Showing {start + 1}–{Math.min(start + PAGE_SIZE, filtered.length)} of {filtered.length}
            </p>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" icon={<ChevronLeft size={13} />} onClick={() => setPage((p) => Math.max(1, Math.min(p, pageCount) - 1))} disabled={safePage <= 1} aria-label="Previous page">
                Prev
              </Button>
              {Array.from({ length: pageCount }, (_, i) => i + 1)
                .filter((n) => n === 1 || n === pageCount || Math.abs(n - safePage) <= 1)
                .map((n, idx, arr) => (
                  <span key={n} className="flex items-center gap-1.5">
                    {idx > 0 && n - arr[idx - 1] > 1 ? <span className="text-[11px] text-faint">…</span> : null}
                    <button
                      type="button"
                      onClick={() => setPage(n)}
                      aria-current={n === safePage ? 'page' : undefined}
                      aria-label={`Page ${n}`}
                      className={clsx(
                        'tnum h-7 min-w-7 rounded-md border px-1.5 text-[11.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime/60',
                        n === safePage ? 'border-lime/60 bg-lime/15 text-ink' : 'border-line bg-panel2/40 text-muted hover:text-ink',
                      )}
                    >
                      {n}
                    </button>
                  </span>
                ))}
              <Button variant="ghost" size="sm" onClick={() => setPage((p) => Math.min(pageCount, Math.min(p, pageCount) + 1))} disabled={safePage >= pageCount} aria-label="Next page">
                Next <ChevronRight size={13} />
              </Button>
            </div>
          </div>
        ) : null}
      </SectionCard>

      <p className="flex items-start gap-1.5 px-1 text-[11px] leading-relaxed text-faint">
        <ActivityIcon size={12} className="mt-0.5 shrink-0" />
        Activity entries are written automatically by workspace actions and persist in this browser’s local storage. Times are shown in your local timezone. Exported CSV files contain the currently filtered rows.
      </p>
    </div>
  );
}
