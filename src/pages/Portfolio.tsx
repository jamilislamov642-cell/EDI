import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { makeNewProject, type ProjectInput } from '@/store/factories';
import { Badge, Button, EmptyState, ProjectStatusBadge } from '@/components/ui';
import { ProjectFormModal } from '@/components/ProjectFormModal';
import { ASSET_TYPES, PROJECT_STATUSES, REGIONS, type AssetType, type Project, type ProjectStatus, type RegionId } from '@/types/models';
import { computePortfolioMetrics, isCommitted, projectBaseResultCached } from '@/domain/portfolio';
import { downloadTextFile, portfolioCsv } from '@/domain/export';
import { fmtEmissions, fmtMWh, fmtUsdM } from '@/domain/format';

const PAGE_SIZE = 8;

type ColKey = 'region' | 'assetType' | 'status' | 'capitalCost' | 'npv' | 'payback' | 'annualOutput' | 'annualEmissions' | 'sponsor' | 'discountRate';
type SortKey = 'name' | ColKey;

const COLUMNS: Array<{ key: ColKey; label: string; defaultVisible: boolean }> = [
  { key: 'region', label: 'Region', defaultVisible: true },
  { key: 'assetType', label: 'Asset type', defaultVisible: true },
  { key: 'status', label: 'Status', defaultVisible: true },
  { key: 'capitalCost', label: 'Capital (USD m)', defaultVisible: true },
  { key: 'npv', label: 'Base NPV (USD m)', defaultVisible: true },
  { key: 'payback', label: 'Payback', defaultVisible: true },
  { key: 'annualOutput', label: 'Annual output', defaultVisible: true },
  { key: 'annualEmissions', label: 'Annual emissions', defaultVisible: true },
  { key: 'sponsor', label: 'Sponsor', defaultVisible: false },
  { key: 'discountRate', label: 'Discount rate', defaultVisible: false },
];

const DEFAULT_VISIBLE: Record<ColKey, boolean> = COLUMNS.reduce(
  (acc, c) => ({ ...acc, [c.key]: c.defaultVisible }),
  {} as Record<ColKey, boolean>,
);

interface Row {
  p: Project;
  npv: number;
  paybackPeriodYears: number | null;
  paybackYear: number | null;
  annualEmissions: number;
}

function sortValue(r: Row, key: SortKey): string | number {
  switch (key) {
    case 'name':
      return r.p.name.toLowerCase();
    case 'region':
      return r.p.region;
    case 'assetType':
      return r.p.assetType;
    case 'status':
      return PROJECT_STATUSES.indexOf(r.p.status);
    case 'capitalCost':
      return r.p.capitalCost;
    case 'npv':
      return r.npv;
    case 'payback':
      return r.paybackPeriodYears ?? Infinity;
    case 'annualOutput':
      return r.p.annualOutputMWh;
    case 'annualEmissions':
      return r.annualEmissions;
    case 'sponsor':
      return r.p.sponsor.toLowerCase();
    case 'discountRate':
      return r.p.discountRate;
  }
}

export default function Portfolio() {
  const { state, dispatch, getMeta, toast } = useApp();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [region, setRegion] = useState<RegionId | 'all'>('all');
  const [assetType, setAssetType] = useState<AssetType | 'all'>('all');
  const [status, setStatus] = useState<ProjectStatus | 'all'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [visible, setVisible] = useState<Record<ColKey, boolean>>(DEFAULT_VISIBLE);
  const [colsOpen, setColsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const rows = useMemo<Row[]>(
    () =>
      state.projects.map((p) => {
        const r = projectBaseResultCached(p);
        return {
          p,
          npv: r.npv,
          paybackPeriodYears: r.paybackPeriodYears,
          paybackYear: r.paybackYear,
          annualEmissions: p.annualOutputMWh * p.emissionsFactor,
        };
      }),
    [state.projects],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rows.filter((r) => {
      const p = r.p;
      if (region !== 'all' && p.region !== region) return false;
      if (assetType !== 'all' && p.assetType !== assetType) return false;
      if (status !== 'all' && p.status !== status) return false;
      if (q) {
        const hay = `${p.name} ${p.country} ${p.region} ${p.assetType} ${p.sponsor} ${p.id}`.toLowerCase();
        if (!q.split(/\s+/).every((t) => hay.includes(t))) return false;
      }
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      const va = sortValue(a, sortKey);
      const vb = sortValue(b, sortKey);
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
      return String(va).localeCompare(String(vb)) * dir || a.p.id.localeCompare(b.p.id);
    });
  }, [rows, query, region, assetType, status, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  useEffect(() => {
    setPage(0);
  }, [query, region, assetType, status]);

  // Drop selections for projects that no longer exist (e.g. after a workspace reset).
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(state.projects.map((p) => p.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [state.projects]);

  const metrics = useMemo(() => computePortfolioMetrics(state.projects), [state.projects]);
  const filtersActive = query.trim() !== '' || region !== 'all' || assetType !== 'all' || status !== 'all';

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' || key === 'region' || key === 'assetType' || key === 'status' || key === 'sponsor' ? 'asc' : 'desc');
    }
  }

  function resetFilters() {
    setQuery('');
    setRegion('all');
    setAssetType('all');
    setStatus('all');
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function togglePageSelection() {
    setSelected((prev) => {
      const next = new Set(prev);
      const allSelected = pageRows.length > 0 && pageRows.every((r) => next.has(r.p.id));
      if (allSelected) pageRows.forEach((r) => next.delete(r.p.id));
      else pageRows.forEach((r) => next.add(r.p.id));
      return next;
    });
  }

  function exportCsv(list: Project[], label: string) {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`edi-portfolio-${label}-${stamp}.csv`, portfolioCsv(list), 'text/csv');
    toast(`Exported ${list.length} project${list.length === 1 ? '' : 's'} to CSV (${label}).`, 'success');
  }

  function handleAdd(input: ProjectInput) {
    try {
      const meta = getMeta();
      const { project, activity } = makeNewProject(meta, state.projects, state.activities, input);
      dispatch({ type: 'project/add', project, activity });
      setAddOpen(false);
      toast(`${project.name} added to the demonstration portfolio.`, 'success');
      navigate(`/portfolio/${project.id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add the project.', 'error');
    }
  }

  const selectedProjects = state.projects.filter((p) => selected.has(p.id));
  const allPageSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(r.p.id));

  function SortHeader({ k, children, align = 'left' }: { k: SortKey; children: React.ReactNode; align?: 'left' | 'right' }) {
    const active = sortKey === k;
    return (
      <th scope="col" className={align === 'right' ? 'text-right' : undefined} aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button
          type="button"
          onClick={() => toggleSort(k)}
          className={clsx(
            'inline-flex items-center gap-1 rounded text-[11px] font-semibold uppercase tracking-wide transition-colors hover:text-ink',
            align === 'right' && 'flex-row-reverse',
            active ? 'text-lime' : 'text-muted',
          )}
        >
          {children}
          {active ? sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} /> : <ArrowUpDown size={11} className="opacity-50" />}
        </button>
      </th>
    );
  }

  const colSpan = 2 + COLUMNS.filter((c) => visible[c.key]).length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="kicker flex items-center gap-1.5">
              <Building2 size={12} /> Portfolio registry <Badge tone="lime">DEMO DATA</Badge>
            </p>
            <h2 className="section-title mt-1">Demonstration portfolio</h2>
            <p className="mt-0.5 max-w-2xl text-[12px] leading-snug text-muted">
              {state.projects.length} fictional assets created for this prototype. Project economics, locations and milestones are synthetic and are not BP assets or real
              investments. “Proposal” assets are pipeline and excluded from committed totals.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedProjects.length > 0 ? (
              <Button size="sm" variant="secondary" icon={<Download size={13} />} onClick={() => exportCsv(selectedProjects, 'selected')}>
                Export selected ({selectedProjects.length})
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              icon={<Download size={13} />}
              onClick={() => exportCsv(filtered.map((r) => r.p), filtersActive ? 'filtered' : 'all')}
              disabled={filtered.length === 0}
              title="Exports the rows currently matching your filters and search, in the visible sort order"
            >
              Export CSV{filtersActive ? ' (filtered)' : ''}
            </Button>
            <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setAddOpen(true)}>
              Add project
            </Button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <MiniStat label="Committed projects" value={String(metrics.projectCount)} note={`${metrics.pipelineCount} proposal${metrics.pipelineCount === 1 ? '' : 's'} in pipeline`} />
          <MiniStat label="Capital committed" value={fmtUsdM(metrics.capitalCommitted)} note="Excludes proposals" />
          <MiniStat label="Modeled NPV" value={fmtUsdM(metrics.totalNpv)} note="Base case, engine output" tone="lime" />
          <MiniStat label="Annual output" value={fmtMWh(metrics.annualOutputMWh)} note="Committed assets" />
          <MiniStat label="Annual operational emissions" value={fmtEmissions(metrics.annualEmissions)} note="Operational only" />
        </div>
      </div>

      {/* Table card */}
      <section className="card p-0" data-tour="portfolio-table" aria-label="Portfolio table">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3.5 py-3">
          <div className="relative min-w-[180px] flex-1 sm:max-w-[280px]">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <label htmlFor="portfolio-search" className="sr-only">
              Search projects
            </label>
            <input
              id="portfolio-search"
              className="input h-8 !py-0 pl-8 pr-8 !text-[12.5px]"
              placeholder="Search name, country, sponsor…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
            />
            {query ? (
              <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink">
                <X size={13} />
              </button>
            ) : null}
          </div>
          <label className="sr-only" htmlFor="portfolio-region">
            Filter by region
          </label>
          <select id="portfolio-region" className="input h-8 w-auto !py-0 !text-[12px]" value={region} onChange={(e) => setRegion(e.target.value as RegionId | 'all')}>
            <option value="all">All regions</option>
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="portfolio-type">
            Filter by asset type
          </label>
          <select id="portfolio-type" className="input h-8 w-auto !py-0 !text-[12px]" value={assetType} onChange={(e) => setAssetType(e.target.value as AssetType | 'all')}>
            <option value="all">All asset types</option>
            {ASSET_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="portfolio-status">
            Filter by status
          </label>
          <select id="portfolio-status" className="input h-8 w-auto !py-0 !text-[12px]" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus | 'all')}>
            <option value="all">All statuses</option>
            {PROJECT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {filtersActive ? (
            <button type="button" onClick={resetFilters} className="btn btn-ghost btn-sm">
              <RotateCcw size={12} /> Reset filters
            </button>
          ) : null}

          <div className="relative ml-auto">
            <Button size="sm" variant="secondary" icon={<Columns3 size={13} />} onClick={() => setColsOpen((v) => !v)} aria-expanded={colsOpen} aria-haspopup="true">
              Columns
            </Button>
            {colsOpen ? (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setColsOpen(false)} aria-hidden="true" />
                <div className="fade-in absolute right-0 z-20 mt-1.5 w-[210px] rounded-xl border border-linestrong bg-panel3 p-2 shadow-2xl" role="group" aria-label="Toggle columns">
                  <p className="kicker px-1.5 pb-1.5">Visible columns</p>
                  {COLUMNS.map((c) => (
                    <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 text-[12.5px] text-ink hover:bg-panel2">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-[var(--c-lime)]"
                        checked={visible[c.key]}
                        onChange={(e) => setVisible((v) => ({ ...v, [c.key]: e.target.checked }))}
                      />
                      {c.label}
                    </label>
                  ))}
                  <button type="button" className="mt-1 w-full rounded-lg px-1.5 py-1.5 text-left text-[11.5px] font-medium text-teal hover:bg-panel2" onClick={() => setVisible(DEFAULT_VISIBLE)}>
                    Restore defaults
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={<Search size={18} />}
            title="No projects match these filters"
            body="Adjust the search text, region, asset type or status filters, or reset them to see the whole demonstration portfolio."
            action={
              <Button size="sm" variant="secondary" icon={<RotateCcw size={13} />} onClick={resetFilters}>
                Reset filters
              </Button>
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th scope="col" className="w-9">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-[var(--c-lime)]"
                        checked={allPageSelected}
                        onChange={togglePageSelection}
                        aria-label="Select all projects on this page"
                      />
                    </th>
                    <SortHeader k="name">Project</SortHeader>
                    {visible.region ? <SortHeader k="region">Region</SortHeader> : null}
                    {visible.assetType ? <SortHeader k="assetType">Asset type</SortHeader> : null}
                    {visible.status ? <SortHeader k="status">Status</SortHeader> : null}
                    {visible.capitalCost ? (
                      <SortHeader k="capitalCost" align="right">
                        Capital
                      </SortHeader>
                    ) : null}
                    {visible.npv ? (
                      <SortHeader k="npv" align="right">
                        Base NPV
                      </SortHeader>
                    ) : null}
                    {visible.payback ? (
                      <SortHeader k="payback" align="right">
                        Payback
                      </SortHeader>
                    ) : null}
                    {visible.annualOutput ? (
                      <SortHeader k="annualOutput" align="right">
                        Annual output
                      </SortHeader>
                    ) : null}
                    {visible.annualEmissions ? (
                      <SortHeader k="annualEmissions" align="right">
                        Annual emissions
                      </SortHeader>
                    ) : null}
                    {visible.sponsor ? <SortHeader k="sponsor">Sponsor</SortHeader> : null}
                    {visible.discountRate ? (
                      <SortHeader k="discountRate" align="right">
                        Discount rate
                      </SortHeader>
                    ) : null}
                    <th scope="col" className="text-right">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => {
                    const p = r.p;
                    const checked = selected.has(p.id);
                    return (
                      <tr key={p.id} className={clsx('cursor-pointer', checked && 'bg-[var(--c-lime-soft)]/40')} onClick={() => navigate(`/portfolio/${p.id}`)}>
                        <td onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-[var(--c-lime)]"
                            checked={checked}
                            onChange={() => toggleSelected(p.id)}
                            aria-label={`Select ${p.name}`}
                          />
                        </td>
                        <td>
                          <Link
                            to={`/portfolio/${p.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="block max-w-[260px] font-medium text-ink hover:text-lime hover:underline"
                          >
                            <span className="block truncate">{p.name}</span>
                          </Link>
                          <span className="block text-[11px] text-faint">
                            {p.id.toUpperCase()} · {p.country} · {isCommitted(p) ? 'Committed' : 'Pipeline proposal'}
                          </span>
                        </td>
                        {visible.region ? <td className="whitespace-nowrap text-muted">{p.region}</td> : null}
                        {visible.assetType ? <td className="whitespace-nowrap text-muted">{p.assetType}</td> : null}
                        {visible.status ? (
                          <td>
                            <ProjectStatusBadge status={p.status} />
                          </td>
                        ) : null}
                        {visible.capitalCost ? <td className="tnum text-right">{fmtUsdM(p.capitalCost)}</td> : null}
                        {visible.npv ? <td className={clsx('tnum text-right font-medium', r.npv >= 0 ? 'text-ink' : 'text-amber')}>{fmtUsdM(r.npv)}</td> : null}
                        {visible.payback ? (
                          <td className="tnum whitespace-nowrap text-right text-muted">
                            {r.paybackPeriodYears === null ? (
                              <span className="text-amber" title="Cumulative cash flow does not turn positive within the analysis horizon">
                                Not reached
                              </span>
                            ) : (
                              <>
                                {r.paybackPeriodYears} yrs<span className="ml-1 text-[11px] text-faint">({r.paybackYear})</span>
                              </>
                            )}
                          </td>
                        ) : null}
                        {visible.annualOutput ? <td className="tnum whitespace-nowrap text-right">{fmtMWh(p.annualOutputMWh)}</td> : null}
                        {visible.annualEmissions ? <td className="tnum whitespace-nowrap text-right">{fmtEmissions(r.annualEmissions)}</td> : null}
                        {visible.sponsor ? <td className="max-w-[160px] truncate text-muted">{p.sponsor}</td> : null}
                        {visible.discountRate ? <td className="tnum text-right">{(p.discountRate * 100).toFixed(1)}%</td> : null}
                        <td className="text-right" onClick={(e) => e.stopPropagation()}>
                          <Link to={`/portfolio/${p.id}`} className="btn btn-ghost btn-sm" aria-label={`Open ${p.name}`}>
                            Open
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3.5 py-2.5 text-[12px] text-muted">
              <span className="tnum">
                Showing {safePage * PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} of {filtered.length}
                {filtersActive ? ` (filtered from ${state.projects.length})` : ''}
                {selected.size > 0 ? ` · ${selected.size} selected` : ''}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={safePage === 0}
                  aria-label="Previous page"
                >
                  <ChevronLeft size={13} /> Prev
                </button>
                {Array.from({ length: totalPages }, (_, i) => i)
                  .filter((i) => i === 0 || i === totalPages - 1 || Math.abs(i - safePage) <= 1)
                  .map((i, idx, arr) => (
                    <span key={i} className="flex items-center gap-1.5">
                      {idx > 0 && i - arr[idx - 1] > 1 ? <span className="text-faint">…</span> : null}
                      <button
                        type="button"
                        onClick={() => setPage(i)}
                        aria-current={i === safePage ? 'page' : undefined}
                        aria-label={`Page ${i + 1}`}
                        className={clsx(
                          'tnum h-7 min-w-7 rounded-lg border px-1.5 text-[12px] font-medium transition-colors',
                          i === safePage ? 'border-[var(--c-lime)]/60 bg-[var(--c-lime-soft)] text-lime' : 'border-line bg-panel2 text-muted hover:text-ink',
                        )}
                      >
                        {i + 1}
                      </button>
                    </span>
                  ))}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={safePage >= totalPages - 1}
                  aria-label="Next page"
                >
                  Next <ChevronRight size={13} />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      <p className="px-1 text-[11px] leading-snug text-faint">
        NPV, payback and emissions are deterministic engine outputs from each project’s submitted base assumptions (constant real prices, no tax or financing). Click column headings to
        sort; selections persist across pages and can be exported together. Table columns hidden here still appear in the CSV export.
      </p>

      <ProjectFormModal open={addOpen} onClose={() => setAddOpen(false)} mode="create" onSubmit={handleAdd} />
    </div>
  );
}

function MiniStat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: 'lime' }) {
  return (
    <div className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
      <p className="kicker">{label}</p>
      <p className={clsx('tnum mt-0.5 text-[19px] font-semibold leading-tight', tone === 'lime' ? 'text-lime' : 'text-ink')}>{value}</p>
      <p className="text-[11px] text-muted">{note}</p>
    </div>
  );
}
