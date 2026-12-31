import { useEffect, useMemo, useRef, useState } from 'react';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import countries110m from 'world-atlas/countries-110m.json';
import { ExternalLink, List, MapPin, Plus, Minus, RotateCcw, Map as MapIcon } from 'lucide-react';
import clsx from 'clsx';
import type { AssetType, Project, PublicAsset } from '@/types/models';
import { ASSET_TYPES, REGIONS } from '@/types/models';
import { PUBLIC_ASSETS, publicAssetTypeLabel } from '@/domain/bpFacts';
import { projectBaseResultCached } from '@/domain/portfolio';
import { fmtEmissions, fmtMWh, fmtUsdM } from '@/domain/format';
import { Badge, Button, EmptyState, IconButton, InfoTip, ProjectStatusBadge } from '@/components/ui';

const VIEW_W = 960;
const VIEW_H = 460;

// Offline world geometry (Natural Earth 110m via world-atlas). Computed once when this lazy chunk loads.
const topo = countries110m as unknown as { objects: { countries: unknown } };
const land = feature(topo as never, topo.objects.countries as never) as unknown as { features: unknown[] };
const projection = geoNaturalEarth1().fitExtent(
  [
    [8, 8],
    [VIEW_W - 8, VIEW_H - 8],
  ],
  land as never,
);
const pathGen = geoPath(projection);
const COUNTRY_PATHS: string[] = land.features.map((f) => pathGen(f as never) ?? '').filter(Boolean);

export const ASSET_TYPE_COLOR: Record<AssetType, string> = {
  'Offshore wind': '#38D6C3',
  'Onshore wind': '#72A7FF',
  Solar: '#F4B860',
  'Battery storage': '#B59CFF',
  'Gas generation': '#F07178',
  'Energy infrastructure': '#9AAAC0',
  'Charging infrastructure': '#B8F34A',
};

const PUBLIC_TYPE_COLOR: Record<string, string> = {
  'Gas project': '#38D6C3',
  'Oil project': '#F4B860',
  LNG: '#72A7FF',
  'Offshore wind JV': '#B8F34A',
  'Integrated venture': '#B59CFF',
  'Carbon capture & storage': '#9AAAC0',
  'Low-carbon power': '#B8F34A',
  'Green hydrogen': '#38D6C3',
  Refinery: '#F07178',
  Lubricants: '#F4B860',
};

type DemoMetric = 'capital' | 'npv' | 'emissions';
type MapMode = 'public' | 'demo';

interface HoverState {
  x: number;
  y: number;
  id: string;
  kind: 'project' | 'asset';
}

interface DemoMarker {
  id: string;
  x: number;
  y: number;
  r: number;
  color: string;
  project: Project;
  value: number;
}

interface PublicMarker {
  id: string;
  x: number;
  y: number;
  color: string;
  asset: PublicAsset;
}

function demoMetricValue(p: Project, metric: DemoMetric): number {
  if (metric === 'capital') return p.capitalCost;
  if (metric === 'emissions') return p.annualOutputMWh * p.emissionsFactor;
  return Math.max(0, projectBaseResultCached(p).npv);
}

const DEMO_METRIC_LABEL: Record<DemoMetric, string> = {
  capital: 'Capital cost (USD m)',
  npv: 'Modeled NPV (USD m)',
  emissions: 'Annual operational emissions (tCO2e)',
};

function markerValueText(p: Project, metric: DemoMetric): string {
  if (metric === 'capital') return fmtUsdM(p.capitalCost);
  if (metric === 'emissions') return `${fmtEmissions(p.annualOutputMWh * p.emissionsFactor)} / yr`;
  return fmtUsdM(projectBaseResultCached(p).npv);
}

export default function WorldMap({
  projects,
  initialMode = 'public',
  initialSelectedId = null,
  onOpenProject,
  onOpenEvidence,
}: {
  projects: Project[];
  assets?: PublicAsset[];
  initialMode?: MapMode;
  initialSelectedId?: string | null;
  onOpenProject: (projectId: string) => void;
  onOpenEvidence: (sourceId: string) => void;
}) {
  const [mode, setMode] = useState<MapMode>(initialMode);
  const [region, setRegion] = useState<string>('All');
  const [typeFilter, setTypeFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [metric, setMetric] = useState<DemoMetric>('capital');
  const [view, setView] = useState<'map' | 'list'>('map');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [view3d, setView3d] = useState({ k: 1, x: 0, y: 0 });

  useEffect(() => {
    setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ px: number; py: number; moved: boolean; active: boolean }>({ px: 0, py: 0, moved: false, active: false });
  const viewRef = useRef(view3d);
  viewRef.current = view3d;

  // Wheel zoom needs a non-passive native listener so the page does not scroll while zooming.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || view === 'list') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const cx = ((e.clientX - rect.left) / rect.width) * VIEW_W;
      const cy = ((e.clientY - rect.top) / rect.height) * VIEW_H;
      setView3d((v) => {
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        const k = Math.max(1, Math.min(7, v.k * factor));
        const ratio = k / v.k;
        return { k, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [view]);

  function zoomBy(factor: number) {
    setView3d((v) => {
      const k = Math.max(1, Math.min(7, v.k * factor));
      const ratio = k / v.k;
      const cx = VIEW_W / 2;
      const cy = VIEW_H / 2;
      return { k, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio };
    });
  }

  function resetView() {
    setView3d({ k: 1, x: 0, y: 0 });
    setHover(null);
  }

  function switchMode(next: MapMode) {
    setMode(next);
    setRegion('All');
    setTypeFilter('All');
    setStatusFilter('All');
    setSelectedId(null);
    setHover(null);
  }

  const demoMarkers = useMemo<DemoMarker[]>(() => {
    const filtered = projects.filter(
      (p) =>
        (region === 'All' || p.region === region) &&
        (typeFilter === 'All' || p.assetType === typeFilter) &&
        (statusFilter === 'All' || p.status === statusFilter),
    );
    const values = filtered.map((p) => demoMetricValue(p, metric));
    const max = Math.max(1, ...values);
    return filtered
      .map((p, i) => {
        const pos = projection([p.longitude, p.latitude]);
        if (!pos) return null;
        const value = values[i];
        const r = 4.5 + Math.sqrt(Math.max(0, value) / max) * 11;
        return { id: p.id, x: pos[0], y: pos[1], r, color: ASSET_TYPE_COLOR[p.assetType], project: p, value };
      })
      .filter((m): m is DemoMarker => Boolean(m));
  }, [projects, region, typeFilter, statusFilter, metric]);

  const publicMarkers = useMemo<PublicMarker[]>(() => {
    const filtered = PUBLIC_ASSETS.filter(
      (a) =>
        (region === 'All' || a.countryOrRegion === region) &&
        (typeFilter === 'All' || a.assetType === typeFilter) &&
        (statusFilter === 'All' || a.status === statusFilter),
    );
    return filtered
      .map((a) => {
        const pos = projection([a.longitude, a.latitude]);
        if (!pos) return null;
        return { id: a.id, x: pos[0], y: pos[1], color: PUBLIC_TYPE_COLOR[a.assetType] ?? '#72A7FF', asset: a };
      })
      .filter((m): m is PublicMarker => Boolean(m));
  }, [region, typeFilter, statusFilter]);

  const typeOptions = mode === 'demo' ? [...ASSET_TYPES] : Array.from(new Set(PUBLIC_ASSETS.map((a) => a.assetType)));
  const statusOptions = mode === 'demo' ? ['Proposal', 'Active development', 'Under review', 'Operating'] : Array.from(new Set(PUBLIC_ASSETS.map((a) => a.status)));
  const regionOptions = mode === 'demo' ? [...REGIONS] : Array.from(new Set(PUBLIC_ASSETS.map((a) => a.countryOrRegion)));

  const totalCount = mode === 'demo' ? projects.length : PUBLIC_ASSETS.length;
  const shownCount = mode === 'demo' ? demoMarkers.length : publicMarkers.length;

  const selectedProject = mode === 'demo' ? projects.find((p) => p.id === selectedId) ?? null : null;
  const selectedAsset = mode === 'public' ? PUBLIC_ASSETS.find((a) => a.id === selectedId) ?? null : null;

  function pointerToView(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = containerRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function handlePointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return;
    dragRef.current = { px: e.clientX, py: e.clientY, moved: false, active: true };
    svgRef.current?.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const d = dragRef.current;
    if (!d.active) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    const rect = svgRef.current!.getBoundingClientRect();
    const sx = VIEW_W / rect.width;
    const sy = VIEW_H / rect.height;
    d.px = e.clientX;
    d.py = e.clientY;
    setView3d((v) => ({ ...v, x: v.x + dx * sx, y: v.y + dy * sy }));
    setHover(null);
  }

  function handlePointerUp(e: React.PointerEvent<SVGSVGElement>) {
    const d = dragRef.current;
    if (d.active && !d.moved && e.target === svgRef.current) setSelectedId(null);
    d.active = false;
    try {
      svgRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // pointer capture may already be released
    }
  }

  const hoverProject = hover?.kind === 'project' ? demoMarkers.find((m) => m.id === hover.id) : undefined;
  const hoverAsset = hover?.kind === 'asset' ? publicMarkers.find((m) => m.id === hover.id) : undefined;

  return (
    <div>
      {/* Mode toggle + badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-[10px] border border-line bg-bg p-0.5" role="group" aria-label="Map dataset">
          <button
            type="button"
            aria-pressed={mode === 'public'}
            onClick={() => switchMode('public')}
            className={clsx(
              'rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors',
              mode === 'public' ? 'bg-[var(--c-teal-soft)] text-teal' : 'text-muted hover:text-ink',
            )}
          >
            Public portfolio
          </button>
          <button
            type="button"
            aria-pressed={mode === 'demo'}
            onClick={() => switchMode('demo')}
            className={clsx(
              'rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors',
              mode === 'demo' ? 'bg-[var(--c-lime-soft)] text-lime' : 'text-muted hover:text-ink',
            )}
          >
            Demonstration scenarios
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'public' ? (
            <Badge tone="teal">PUBLIC PORTFOLIO · verified public disclosures</Badge>
          ) : (
            <Badge tone="lime">DEMONSTRATION SCENARIOS · synthetic portfolio</Badge>
          )}
          <div className="inline-flex rounded-lg border border-line bg-bg p-0.5" role="group" aria-label="Map or list view">
            <IconButton label="Map view" active={view === 'map'} onClick={() => setView('map')} className="h-7 w-7">
              <MapIcon size={14} />
            </IconButton>
            <IconButton label="List view" active={view === 'list'} onClick={() => setView('list')} className="h-7 w-7">
              <List size={14} />
            </IconButton>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <div>
          <label className="label" htmlFor="map-region">
            {mode === 'demo' ? 'Region' : 'Location'}
          </label>
          <select id="map-region" className="input" value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="All">All {mode === 'demo' ? 'regions' : 'locations'}</option>
            {regionOptions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="map-type">
            Asset type
          </label>
          <select id="map-type" className="input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="All">All types</option>
            {typeOptions.map((t) => (
              <option key={t} value={t}>
                {mode === 'demo' ? t : publicAssetTypeLabel(t as PublicAsset['assetType'])}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="map-status">
            Status
          </label>
          <select id="map-status" className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="All">All statuses</option>
            {statusOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="map-metric">
            Marker size / metric
          </label>
          {mode === 'demo' ? (
            <select id="map-metric" className="input" value={metric} onChange={(e) => setMetric(e.target.value as DemoMetric)}>
              <option value="capital">Capital cost</option>
              <option value="npv">Modeled NPV</option>
              <option value="emissions">Annual operational emissions</option>
            </select>
          ) : (
            <select id="map-metric" className="input" value="none" disabled aria-label="Public assets have no disclosed project-level metric">
              <option value="none">No disclosed metric (uniform markers)</option>
            </select>
          )}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-faint">
        <span>
          Showing {shownCount} of {totalCount} {mode === 'demo' ? 'demonstration projects' : 'public assets'}
          {mode === 'public' ? ' · project-level capex and returns are not publicly disclosed' : ' · marker size = ' + DEMO_METRIC_LABEL[metric]}
        </span>
        {(region !== 'All' || typeFilter !== 'All' || statusFilter !== 'All') && (
          <button
            type="button"
            className="text-lime hover:underline"
            onClick={() => {
              setRegion('All');
              setTypeFilter('All');
              setStatusFilter('All');
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {view === 'map' ? (
        <div
          ref={containerRef}
          className={clsx(
            'relative mt-2 overflow-hidden rounded-xl border',
            mode === 'public' ? 'border-line' : 'border-[rgba(184,243,74,0.28)]',
          )}
          style={{ backgroundColor: mode === 'public' ? 'var(--c-map-ocean)' : 'var(--c-bg-deep)' }}
        >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="block h-auto w-full touch-none select-none"
            style={{ cursor: dragRef.current.moved ? 'grabbing' : 'grab' }}
            role="img"
            aria-label={
              mode === 'public'
                ? `World map of ${shownCount} public BP assets. Use list view for an accessible table.`
                : `World map of ${shownCount} demonstration projects. Use list view for an accessible table.`
            }
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <g transform={`translate(${view3d.x} ${view3d.y}) scale(${view3d.k})`}>
              {COUNTRY_PATHS.map((d, i) => (
                <path
                  key={i}
                  d={d}
                  fill={mode === 'public' ? 'var(--c-map-land)' : 'var(--c-panel-3)'}
                  stroke={mode === 'public' ? 'var(--c-map-stroke)' : 'var(--c-bg-deep)'}
                  strokeWidth={0.5}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {mode === 'demo'
                ? demoMarkers.map((m) => {
                    const selected = m.id === selectedId;
                    return (
                      <g
                        key={m.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`${m.project.name}, ${m.project.region}, ${DEMO_METRIC_LABEL[metric]} ${markerValueText(m.project, metric)}`}
                        transform={`translate(${m.x} ${m.y})`}
                        style={{ cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!dragRef.current.moved) setSelectedId(m.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(m.id);
                          }
                        }}
                        onMouseEnter={(e) => {
                          const p = pointerToView(e);
                          setHover({ x: p.x, y: p.y, id: m.id, kind: 'project' });
                        }}
                        onMouseMove={(e) => {
                          const p = pointerToView(e);
                          setHover({ x: p.x, y: p.y, id: m.id, kind: 'project' });
                        }}
                        onMouseLeave={() => setHover(null)}
                        onFocus={() => setHover(null)}
                      >
                        {selected ? <circle r={m.r + 4.5} fill="none" stroke="var(--c-lime)" strokeWidth={2} /> : null}
                        <circle r={m.r} fill={m.color} fillOpacity={0.82} stroke="var(--c-bg)" strokeWidth={1.2} />
                        {selected ? <circle r={2.6} fill="var(--c-bg)" /> : null}
                      </g>
                    );
                  })
                : publicMarkers.map((m) => {
                    const selected = m.id === selectedId;
                    const approx = m.asset.approximateLocation;
                    return (
                      <g
                        key={m.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`${m.asset.name}, ${m.asset.countryOrRegion}, ${m.asset.status}${approx ? ', approximate location' : ''}`}
                        transform={`translate(${m.x} ${m.y})`}
                        style={{ cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!dragRef.current.moved) setSelectedId(m.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(m.id);
                          }
                        }}
                        onMouseEnter={(e) => {
                          const p = pointerToView(e);
                          setHover({ x: p.x, y: p.y, id: m.id, kind: 'asset' });
                        }}
                        onMouseMove={(e) => {
                          const p = pointerToView(e);
                          setHover({ x: p.x, y: p.y, id: m.id, kind: 'asset' });
                        }}
                        onMouseLeave={() => setHover(null)}
                      >
                        {selected ? <circle r={11.5} fill="none" stroke="var(--c-lime)" strokeWidth={2} /> : null}
                        {approx ? (
                          <>
                            <circle r={6.5} fill="none" stroke={m.color} strokeWidth={2} strokeDasharray="2.5 2" />
                            <circle r={2.4} fill={m.color} />
                          </>
                        ) : (
                          <circle r={5.6} fill={m.color} stroke="var(--c-bg)" strokeWidth={1.4} />
                        )}
                      </g>
                    );
                  })}
            </g>
          </svg>

          {/* Zoom controls */}
          <div className="absolute right-2.5 top-2.5 flex flex-col gap-1 rounded-lg border border-line bg-panel/90 p-1 backdrop-blur">
            <IconButton label="Zoom in" onClick={() => zoomBy(1.35)}>
              <Plus size={14} />
            </IconButton>
            <IconButton label="Zoom out" onClick={() => zoomBy(1 / 1.35)}>
              <Minus size={14} />
            </IconButton>
            <IconButton label="Reset map view" onClick={resetView}>
              <RotateCcw size={13} />
            </IconButton>
          </div>
          <div className="pointer-events-none absolute bottom-2 left-2.5 rounded-md bg-panel/80 px-2 py-1 text-[10.5px] text-muted backdrop-blur">
            Drag to pan · scroll or buttons to zoom · click a marker for details
          </div>

          {hover && (hoverProject || hoverAsset) ? (
            <div
              className="pointer-events-none absolute z-20 w-[220px] rounded-lg border border-line bg-panel3 px-2.5 py-2 text-[11.5px] shadow-xl"
              style={{ left: Math.min(hover.x + 14, (containerRef.current?.clientWidth ?? 400) - 232), top: Math.max(6, hover.y - 12), boxShadow: 'var(--c-shadow)' }}
            >
              {hoverProject ? (
                <>
                  <p className="font-semibold text-ink">{hoverProject.project.name}</p>
                  <p className="text-muted">
                    {hoverProject.project.country} · {hoverProject.project.region}
                  </p>
                  <p className="mt-1 text-muted">
                    {hoverProject.project.assetType} · {hoverProject.project.status}
                  </p>
                  <p className="tnum mt-1 font-medium text-lime">
                    {DEMO_METRIC_LABEL[metric]}: {markerValueText(hoverProject.project, metric)}
                  </p>
                </>
              ) : null}
              {hoverAsset ? (
                <>
                  <p className="font-semibold text-ink">{hoverAsset.asset.name}</p>
                  <p className="text-muted">{hoverAsset.asset.countryOrRegion}</p>
                  <p className="mt-1 text-muted">
                    {publicAssetTypeLabel(hoverAsset.asset.assetType)} · {hoverAsset.asset.status}
                  </p>
                  {hoverAsset.asset.approximateLocation ? (
                    <p className="mt-1 text-amber">Approximate regional marker — not a verified site location</p>
                  ) : null}
                  <p className="mt-1 text-faint">Click for details and source</p>
                </>
              ) : null}
            </div>
          ) : null}

          {shownCount === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center bg-panel/70">
              <EmptyState title="No markers match the current filters" body="Adjust or clear the filters to see assets on the map." />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="mt-2 max-h-[380px] overflow-auto rounded-xl border border-line">
          <table className="table-base">
            <thead className="sticky top-0 z-10 bg-panel2">
              <tr>
                <th>Name</th>
                <th>{mode === 'demo' ? 'Region' : 'Location'}</th>
                <th>Type</th>
                <th>Status</th>
                {mode === 'demo' ? <th className="text-right">{DEMO_METRIC_LABEL[metric]}</th> : null}
              </tr>
            </thead>
            <tbody>
              {mode === 'demo'
                ? demoMarkers.map((m) => (
                    <tr
                      key={m.id}
                      className={clsx('cursor-pointer', selectedId === m.id && 'bg-[var(--c-lime-soft)]')}
                      onClick={() => setSelectedId(m.id)}
                    >
                      <td>
                        <button type="button" className="text-left font-medium text-ink hover:text-lime" onClick={() => setSelectedId(m.id)}>
                          {m.project.name}
                        </button>
                      </td>
                      <td className="text-muted">{m.project.region}</td>
                      <td className="text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: m.color }} />
                          {m.project.assetType}
                        </span>
                      </td>
                      <td>
                        <ProjectStatusBadge status={m.project.status} />
                      </td>
                      <td className="tnum text-right">{markerValueText(m.project, metric)}</td>
                    </tr>
                  ))
                : publicMarkers.map((m) => (
                    <tr
                      key={m.id}
                      className={clsx('cursor-pointer', selectedId === m.id && 'bg-[var(--c-teal-soft)]')}
                      onClick={() => setSelectedId(m.id)}
                    >
                      <td>
                        <button type="button" className="text-left font-medium text-ink hover:text-teal" onClick={() => setSelectedId(m.id)}>
                          {m.asset.name}
                        </button>
                      </td>
                      <td className="text-muted">{m.asset.countryOrRegion}</td>
                      <td className="text-muted">{publicAssetTypeLabel(m.asset.assetType)}</td>
                      <td>
                        <Badge tone={m.asset.status === 'Divestment completed' ? 'muted' : m.asset.status === 'Operating' || m.asset.status === 'Start-up reported' ? 'teal' : 'sky'}>
                          {m.asset.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
              {shownCount === 0 ? (
                <tr>
                  <td colSpan={mode === 'demo' ? 5 : 4}>
                    <EmptyState title="No rows match the current filters" body="Adjust or clear the filters." />
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}

      {/* Legend */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-muted">
        {mode === 'demo'
          ? (typeOptions as string[]).map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: ASSET_TYPE_COLOR[t as AssetType] }} />
                {t}
              </span>
            ))
          : Array.from(new Set(PUBLIC_ASSETS.map((a) => a.assetType))).map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PUBLIC_TYPE_COLOR[t] ?? '#72A7FF' }} />
                {publicAssetTypeLabel(t)}
              </span>
            ))}
        <span className="inline-flex items-center gap-1.5 text-faint">
          {mode === 'demo' ? (
            <>
              <InfoTip content="Marker size scales with the selected metric. Values are synthetic demonstration data." wide={false} />
              Size = {DEMO_METRIC_LABEL[metric]}
            </>
          ) : (
            <>
              <InfoTip content="Assets whose coordinates are approximate regional markers are shown as hollow dashed rings. EDI does not estimate project-level economics." wide={false} />
              Hollow dashed = approximate location
            </>
          )}
        </span>
      </div>

      {/* Selected details */}
      {selectedProject ? (
        <div className="card-2 mt-3 p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[14px] font-semibold text-ink">{selectedProject.name}</h3>
                <ProjectStatusBadge status={selectedProject.status} />
                <Badge tone="lime">DEMO DATA</Badge>
              </div>
              <p className="mt-0.5 text-[12px] text-muted">
                {selectedProject.id.toUpperCase()} · {selectedProject.country} · {selectedProject.region} · {selectedProject.assetType}
              </p>
            </div>
            <Button variant="primary" size="sm" icon={<MapPin size={13} />} onClick={() => onOpenProject(selectedProject.id)}>
              Open project
            </Button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 text-[12.5px] sm:grid-cols-4">
            <div>
              <p className="kicker">Capital cost</p>
              <p className="tnum mt-0.5 font-medium text-ink">{fmtUsdM(selectedProject.capitalCost)}</p>
            </div>
            <div>
              <p className="kicker">Modeled NPV</p>
              <p className="tnum mt-0.5 font-medium text-ink">{fmtUsdM(projectBaseResultCached(selectedProject).npv)}</p>
            </div>
            <div>
              <p className="kicker">Annual output</p>
              <p className="tnum mt-0.5 font-medium text-ink">{fmtMWh(selectedProject.annualOutputMWh)}</p>
            </div>
            <div>
              <p className="kicker">Annual operational emissions</p>
              <p className="tnum mt-0.5 font-medium text-ink">{fmtEmissions(selectedProject.annualOutputMWh * selectedProject.emissionsFactor)}</p>
            </div>
          </div>
          <p className="mt-2.5 text-[11.5px] leading-relaxed text-faint">
            Synthetic demonstration project. Coordinates and economics are invented for this prototype and are not a BP asset.
          </p>
        </div>
      ) : null}

      {selectedAsset ? (
        <div className="card-2 mt-3 p-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[14px] font-semibold text-ink">{selectedAsset.name}</h3>
                <Badge tone={selectedAsset.status === 'Divestment completed' ? 'muted' : 'teal'}>{selectedAsset.status}</Badge>
                <Badge tone="teal">PUBLIC FACT</Badge>
              </div>
              <p className="mt-0.5 text-[12px] text-muted">
                {selectedAsset.countryOrRegion} · {publicAssetTypeLabel(selectedAsset.assetType)} · status as of {selectedAsset.statusAsOf}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<ExternalLink size={13} />} onClick={() => onOpenEvidence(selectedAsset.sourceId)}>
                View evidence
              </Button>
              <a className="btn btn-secondary btn-sm" href={selectedAsset.sourceUrl} target="_blank" rel="noreferrer">
                Open source
                <ExternalLink size={12} />
              </a>
            </div>
          </div>
          <p className="mt-2.5 text-[12.5px] leading-relaxed text-ink/90">{selectedAsset.summary}</p>
          <div className="mt-3 grid grid-cols-1 gap-2.5 text-[12px] sm:grid-cols-2">
            <div>
              <p className="kicker">Ownership / interest</p>
              <p className="mt-0.5 text-muted">
                {selectedAsset.ownership}
                {selectedAsset.interestDisclosed && selectedAsset.interestDisclosed !== 'Not disclosed' ? ` · Interest: ${selectedAsset.interestDisclosed}` : ''}
              </p>
            </div>
            <div>
              <p className="kicker">Operated by</p>
              <p className="mt-0.5 text-muted">{selectedAsset.operatedBy ?? 'Not disclosed'}</p>
            </div>
            <div>
              <p className="kicker">Project capital expenditure</p>
              <p className="mt-0.5 text-muted">{selectedAsset.capexDisclosure}</p>
            </div>
            <div>
              <p className="kicker">Source & verification</p>
              <p className="mt-0.5 text-muted">
                {selectedAsset.sourceId} · last verified {selectedAsset.lastVerified}
                {selectedAsset.approximateLocation ? ' · approximate regional marker' : ''}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <p className="mt-2.5 text-[11.5px] text-faint">
          {mode === 'public'
            ? 'Click a marker or a list row to see public asset details and the supporting source. EDI never invents project-level economics.'
            : 'Click a marker or a list row to see demonstration project details.'}
        </p>
      )}
    </div>
  );
}
