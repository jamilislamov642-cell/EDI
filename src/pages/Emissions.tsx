import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Download, Factory, Info, Leaf, Save, Search, ShieldCheck } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { useApp } from '@/store/AppStore';
import { Badge, Button, Callout, EmptyState, ProvenanceBadge } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { AXIS_PROPS, ChartTooltip, GRID_PROPS } from '@/components/charts';
import { makeActivity } from '@/store/factories';
import { findFact, provenanceOfFact } from '@/domain/bpFacts';
import { factValueText } from '@/domain/factFormat';
import { emissionsCsv, downloadTextFile } from '@/domain/export';
import { fmtAxisNumber, fmtEmissions, fmtIntensity, fmtMWh, fmtNum, fmtUsdM } from '@/domain/format';
import { isCommitted, portfolioEmissionsTrend, projectBaseResultCached, summarizeEmissions } from '@/domain/portfolio';
import { ASSET_TYPES, type AssetType, type FactRecord, type Project } from '@/types/models';

const FACTOR_MAX = 2;

const LOW_CARBON_ASSETS: ReadonlySet<AssetType> = new Set<AssetType>(['Solar', 'Offshore wind', 'Onshore wind', 'Battery storage']);

interface EmRow {
  p: Project;
  npv: number;
  lifetimeOutput: number;
  lifetimeEmissions: number;
  annualEmissions: number;
  committed: boolean;
}

interface ScatterPoint {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  annualEmissions: number;
  npv: number;
  assetType: AssetType;
  region: string;
  status: string;
  committed: boolean;
}

function parseFactor(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > FACTOR_MAX) return null;
  return n;
}

export default function Emissions() {
  const { state, dispatch, getMeta, toast, openEvidence } = useApp();
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [assetFilter, setAssetFilter] = useState<'all' | AssetType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'committed' | 'proposal'>('all');

  const rows: EmRow[] = useMemo(
    () =>
      state.projects.map((p) => {
        const r = projectBaseResultCached(p);
        return { p, npv: r.npv, lifetimeOutput: r.lifetimeOutput, lifetimeEmissions: r.lifetimeEmissions, annualEmissions: p.annualOutputMWh * p.emissionsFactor, committed: isCommitted(p) };
      }),
    [state.projects],
  );

  const summary = useMemo(() => summarizeEmissions(state.projects), [state.projects]);
  const committedCount = state.projects.filter(isCommitted).length;
  const proposalCount = state.projects.length - committedCount;
  const trend = useMemo(() => portfolioEmissionsTrend(state.projects, 2025, 2040), [state.projects]);

  const facts = useMemo(() => {
    const f25 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2025');
    const f24 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2024');
    const f19 = findFact(state.facts, 'operational_scope12_emissions', 'FY 2019 baseline');
    const red25 = findFact(state.facts, 'emissions_reduction_vs_2019', 'FY 2025');
    const target = findFact(state.facts, 'target_emissions_reduction_2030', 'By 2030 vs 2019');
    return { f25, f24, f19, red25, target };
  }, [state.facts]);

  const calculatedReduction =
    typeof facts.f25?.value === 'number' && typeof facts.f19?.value === 'number' && facts.f19.value !== 0
      ? (1 - facts.f25.value / facts.f19.value) * 100
      : null;

  const assetData = useMemo(
    () =>
      summary.byAsset
        .filter((r) => r.emissions > 0)
        .map((r) => ({ name: r.assetType, emissionsKt: r.emissions / 1000, projects: r.projectCount }))
        .sort((a, b) => b.emissionsKt - a.emissionsKt),
    [summary],
  );

  const trendData = useMemo(() => trend.map((t) => ({ year: t.year, mt: t.emissions / 1_000_000 })), [trend]);

  const scatterPoints: ScatterPoint[] = useMemo(
    () =>
      rows
        .filter((r) => (assetFilter === 'all' ? true : r.p.assetType === assetFilter))
        .filter((r) => (statusFilter === 'all' ? true : statusFilter === 'committed' ? r.committed : !r.committed))
        .map((r) => ({
          id: r.p.id,
          name: r.p.name,
          x: Math.round(r.annualEmissions / 1000 * 10) / 10,
          y: Math.round(r.npv * 10) / 10,
          z: Math.max(40, Math.sqrt(r.p.annualOutputMWh / 1000)),
          annualEmissions: r.annualEmissions,
          npv: r.npv,
          assetType: r.p.assetType,
          region: r.p.region,
          status: r.p.status,
          committed: r.committed,
        })),
    [rows, assetFilter, statusFilter],
  );

  const factorRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (assetFilter !== 'all' && r.p.assetType !== assetFilter) return false;
      if (statusFilter !== 'all' && (statusFilter === 'committed' ? !r.committed : r.committed)) return false;
      if (q && !`${r.p.id} ${r.p.name} ${r.p.assetType} ${r.p.region} ${r.p.country}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, query, assetFilter, statusFilter]);

  function saveFactor(row: EmRow) {
    const raw = drafts[row.p.id] ?? String(row.p.emissionsFactor);
    const parsed = parseFactor(raw);
    if (parsed === null) return;
    const meta = getMeta();
    const nextValue = Math.round(parsed * 10000) / 10000;
    const updated: Project = { ...row.p, emissionsFactor: nextValue, updatedAt: meta.nowIso };
    const activity = makeActivity(meta, state.activities, {
      type: 'project.updated',
      entityType: 'project',
      entityId: row.p.id,
      entityLabel: row.p.name,
      summary: `Updated emissions factor for “${row.p.name}” from ${row.p.emissionsFactor} to ${nextValue} tCO2e/MWh (operational Scope 1 and 2, demo data).`,
    });
    dispatch({ type: 'project/update', project: updated, activity });
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[row.p.id];
      return next;
    });
    toast(`Emissions factor for ${row.p.name} updated to ${nextValue} tCO2e/MWh`, 'success');
  }

  function exportCsv() {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`edi-emissions-${stamp}.csv`, emissionsCsv(state.projects), 'text/csv');
    toast('Emissions CSV exported', 'success');
  }

  function clearFilters() {
    setQuery('');
    setAssetFilter('all');
    setStatusFilter('all');
  }

  const factTiles: Array<{ key: string; fact: FactRecord | undefined; label: string; value: string; sub: string }> = [
    { key: 'f25', fact: facts.f25, label: 'Operational Scope 1 & 2 · FY 2025', value: facts.f25?.originalValue ?? factValueText(facts.f25), sub: 'Operational control boundary' },
    { key: 'f24', fact: facts.f24, label: 'Operational Scope 1 & 2 · FY 2024', value: facts.f24?.originalValue ?? factValueText(facts.f24), sub: 'Prior year comparative' },
    { key: 'f19', fact: facts.f19, label: '2019 baseline', value: facts.f19?.originalValue ?? factValueText(facts.f19), sub: 'Baseline used for BP reduction aims' },
    { key: 'red', fact: facts.red25, label: 'Reduction vs 2019 · FY 2025', value: facts.red25?.originalValue ?? factValueText(facts.red25), sub: 'Published by BP (rounded)' },
  ];

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="kicker">EMISSIONS · OPERATIONAL BOUNDARY</p>
            <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-ink">Emissions assessment</h1>
            <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-muted">
              Review estimated operational emissions for the demonstration portfolio, compare project NPV against emissions, and edit demo emissions factors inside a validated range. BP’s
              public operational emissions disclosures are shown separately as verified context.
            </p>
          </div>
          <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={exportCsv}>
            Export CSV
          </Button>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <Badge tone="teal">OPERATIONAL SCOPE 1 & 2 ONLY</Badge>
          <Badge tone="violet">DEMO DATA</Badge>
          <Badge tone="sky">MODEL ESTIMATE</Badge>
        </div>
        <div className="mt-3">
          <Callout tone="sky" icon={<Leaf size={16} />} title="Operational boundary — what is and is not counted">
            <div className="space-y-1.5 text-[12.5px] leading-relaxed">
              <p>
                <span className="font-semibold text-ink">Included:</span> operational Scope 1 and 2 emissions within the operational boundary, modeled as annual output × emissions factor (tCO2e
                per MWh) for each demonstration project.
              </p>
              <p>
                <span className="font-semibold text-ink">Excluded:</span> Scope 3 value-chain emissions, product use, sold-product carbon intensity, avoided emissions, offsets and lifecycle
                accounting. Figures here are not comparable with BP’s reported figures or with any other company’s disclosures.
              </p>
            </div>
          </Callout>
        </div>
      </section>

      {/* BP public facts */}
      <SectionCard
        title="BP public operational emissions — verified context"
        subtitle="Published figures from BP disclosures. These company-wide facts are not model inputs and do not include the demonstration portfolio."
        action={<Badge tone="teal">PUBLIC DISCLOSURE · VERIFIED</Badge>}
      >
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
          {factTiles.map((t) => (
            <div key={t.key} className="flex min-w-0 flex-col rounded-xl border border-line bg-panel3/40 p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">{t.label}</p>
              <p className="tnum mt-1 text-[19px] font-semibold leading-tight text-ink">{t.value}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-muted">{t.sub}</p>
              {t.fact ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <ProvenanceBadge kind={provenanceOfFact(t.fact)} />
                  <button
                    type="button"
                    onClick={() => openEvidence({ sourceId: t.fact!.sourceId, section: t.fact!.metricName, period: t.fact!.periodLabel })}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-teal hover:underline"
                  >
                    <ShieldCheck size={11} /> Evidence
                  </button>
                </div>
              ) : null}
            </div>
          ))}
          <div className="flex min-w-0 flex-col rounded-xl border border-dashed border-line bg-panel3/20 p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">EDI calculation from published figures</p>
            <p className="tnum mt-1 text-[19px] font-semibold leading-tight text-sky">{calculatedReduction === null ? '—' : `−${fmtNum(calculatedReduction, 1)}%`}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted">
              {typeof facts.f19?.value === 'number' ? facts.f19.value : '—'} → {typeof facts.f25?.value === 'number' ? facts.f25.value : '—'} MtCO2e (2019 to 2025). Calculated by EDI, shown separately from BP’s published ~37%.
            </p>
            <span className="mt-2">
              <Badge tone="violet">CALCULATED · NOT PUBLISHED</Badge>
            </span>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-panel3/30 px-3 py-2">
          <p className="text-[12px] text-muted">
            <span className="font-semibold text-ink">Published 2030 target:</span> {facts.target?.originalValue ?? factValueText(facts.target)} — Scope 1 and 2 operated emissions vs 2019
            baseline.
          </p>
          {facts.target ? (
            <button
              type="button"
              onClick={() => openEvidence({ sourceId: facts.target!.sourceId, section: facts.target!.metricName, period: facts.target!.periodLabel })}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-teal hover:underline"
            >
              <ShieldCheck size={12} /> View target evidence
            </button>
          ) : null}
        </div>
      </SectionCard>

      {/* Demo KPIs */}
      <SectionCard
        title="Demonstration portfolio — modeled operational emissions"
        subtitle="Computed from the synthetic demonstration projects in this workspace. Proposals are excluded from committed totals."
        action={<Badge tone="violet">DEMO DATA · MODEL ESTIMATE</Badge>}
      >
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-line bg-panel3/40 p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Annual operational emissions · committed</p>
            <p className="tnum mt-1 text-[21px] font-semibold text-ink">{fmtEmissions(summary.annualEmissions, 2)}</p>
            <p className="mt-0.5 text-[11px] text-faint">{committedCount} committed project{committedCount === 1 ? '' : 's'} at full annual output</p>
          </div>
          <div className="rounded-xl border border-line bg-panel3/40 p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Output-weighted emissions intensity</p>
            <p className="tnum mt-1 text-[21px] font-semibold text-ink">{fmtIntensity(summary.intensity, 'MWh')}</p>
            <p className="mt-0.5 text-[11px] text-faint">Annual emissions ÷ annual output</p>
          </div>
          <div className="rounded-xl border border-line bg-panel3/40 p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Modeled annual output · committed</p>
            <p className="tnum mt-1 text-[21px] font-semibold text-ink">{fmtMWh(summary.annualOutputMWh)}</p>
            <p className="mt-0.5 text-[11px] text-faint">Sum of committed project output</p>
          </div>
          <div className="rounded-xl border border-line bg-panel3/40 p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Projects in boundary</p>
            <p className="tnum mt-1 text-[21px] font-semibold text-ink">
              {committedCount} <span className="text-[13px] font-medium text-faint">committed</span>
            </p>
            <p className="mt-0.5 text-[11px] text-faint">{proposalCount} pipeline proposal{proposalCount === 1 ? '' : 's'} shown separately</p>
          </div>
        </div>

        <div className="mt-3 grid gap-3 xl:grid-cols-2">
          <div className="min-w-0 rounded-xl border border-line bg-panel3/30 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[12.5px] font-semibold text-ink">Annual emissions by asset type</h3>
              <span className="text-[10.5px] text-faint">ktCO2e · committed projects · demo data</span>
            </div>
            {assetData.length === 0 ? (
              <p className="mt-6 text-center text-[12px] text-faint">No modeled operational emissions in the current portfolio.</p>
            ) : (
              <div className="mt-2" style={{ width: '100%', height: 230 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={assetData} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }}>
                    <CartesianGrid {...GRID_PROPS} horizontal={false} vertical />
                    <XAxis type="number" {...AXIS_PROPS} tickFormatter={(v: number) => fmtAxisNumber(v)} />
                    <YAxis type="category" dataKey="name" {...AXIS_PROPS} width={92} />
                    <Tooltip
                      cursor={{ fill: 'var(--c-overlay)' }}
                      content={<ChartTooltip format={(v) => `${fmtNum(v, 1)} ktCO2e`} heading={(l) => String(l)} />}
                    />
                    <Bar dataKey="emissionsKt" name="Annual emissions (ktCO2e)" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
                      {assetData.map((d) => (
                        <Cell key={d.name} fill={LOW_CARBON_ASSETS.has(d.name) ? 'var(--c-lime)' : 'var(--c-teal)'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="min-w-0 rounded-xl border border-line bg-panel3/30 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[12.5px] font-semibold text-ink">Modeled emissions trajectory 2025–2040</h3>
              <span className="text-[10.5px] text-faint">MtCO2e per calendar year · committed projects</span>
            </div>
            <div className="mt-2" style={{ width: '100%', height: 230 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendData} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid {...GRID_PROPS} />
                  <XAxis dataKey="year" {...AXIS_PROPS} interval="preserveStartEnd" minTickGap={18} />
                  <YAxis {...AXIS_PROPS} tickFormatter={(v: number) => fmtAxisNumber(v)} width={46} />
                  <Tooltip
                    cursor={{ fill: 'var(--c-overlay)' }}
                    content={<ChartTooltip format={(v) => `${fmtNum(v, 3)} MtCO2e`} heading={(l) => `Calendar year ${l}`} />}
                  />
                  <Bar dataKey="mt" name="Modeled operational emissions (MtCO2e)" fill="var(--c-sky)" radius={[2, 2, 0, 0]} maxBarSize={20} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
        <p className="mt-2.5 text-[11px] leading-snug text-faint">
          Both charts are model estimates: they assume each committed project’s submitted emissions factor stays constant, output follows its modeled growth and degradation profile, and
          projects start operating at their scheduled year. They are not forecasts of real emissions.
        </p>
      </SectionCard>

      {/* NPV vs emissions scatter */}
      <SectionCard
        title="NPV vs annual operational emissions"
        subtitle="Each point is one demonstration project. Click a point to open the project. Bubble area scales with annual output; proposals are shown unfilled-style amber for awareness only."
        action={<Badge tone="sky">MODEL OUTPUT</Badge>}
      >
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="scatter-asset" className="label">
              Asset type
            </label>
            <select id="scatter-asset" value={assetFilter} onChange={(e) => setAssetFilter(e.target.value as 'all' | AssetType)} className="input h-8 w-[150px] !py-0 text-[12px]">
              <option value="all">All asset types</option>
              {ASSET_TYPES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="scatter-status" className="label">
              Status
            </label>
            <select id="scatter-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="input h-8 w-[150px] !py-0 text-[12px]">
              <option value="all">All projects</option>
              <option value="committed">Committed only</option>
              <option value="proposal">Proposals only</option>
            </select>
          </div>
          <div className="flex items-center gap-3 pb-1 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: 'var(--c-teal)' }} /> Committed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: 'var(--c-amber)' }} /> Pipeline proposal
            </span>
          </div>
          {(assetFilter !== 'all' || statusFilter !== 'all') ? (
            <button type="button" onClick={() => { setAssetFilter('all'); setStatusFilter('all'); }} className="pb-1 text-[11.5px] font-medium text-sky hover:underline">
              Reset chart filters
            </button>
          ) : null}
        </div>

        {scatterPoints.length === 0 ? (
          <p className="mt-6 text-center text-[12px] text-faint">No projects match these filters.</p>
        ) : (
          <div className="mt-3" style={{ width: '100%', height: 330 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 12, right: 18, bottom: 18, left: 0 }}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis
                  type="number"
                  dataKey="x"
                  name="Annual emissions"
                  {...AXIS_PROPS}
                  tickFormatter={(v: number) => fmtAxisNumber(v)}
                  label={{ value: 'Annual operational emissions (ktCO2e, demo)', position: 'insideBottom', offset: -10, fill: 'var(--chart-axis)', fontSize: 11 }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  name="Modeled NPV"
                  {...AXIS_PROPS}
                  tickFormatter={(v: number) => fmtAxisNumber(v)}
                  width={54}
                  label={{ value: 'Base NPV (USD m)', angle: -90, position: 'insideLeft', offset: 10, fill: 'var(--chart-axis)', fontSize: 11 }}
                />
                <ZAxis type="number" dataKey="z" range={[60, 320]} />
                <ReferenceLine y={0} stroke="var(--c-line-strong)" strokeWidth={1.2} />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} content={<ScatterTip />} />
                <Scatter
                  data={scatterPoints}
                  isAnimationActive={false}
                  cursor="pointer"
                  onClick={(entry: ScatterPoint | { payload?: ScatterPoint }) => {
                    const pt = (entry as { payload?: ScatterPoint })?.payload ?? (entry as ScatterPoint);
                    if (pt && pt.id) navigate(`/portfolio/${pt.id}`);
                  }}
                >
                  {scatterPoints.map((pt) => (
                    <Cell key={pt.id} fill={pt.committed ? 'var(--c-teal)' : 'var(--c-amber)'} fillOpacity={0.78} stroke={pt.committed ? 'var(--c-teal)' : 'var(--c-amber)'} />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        )}

        <details className="mt-2 rounded-lg border border-line bg-panel3/30 px-3 py-2">
          <summary className="cursor-pointer text-[12px] font-medium text-muted hover:text-ink">View the same data as a table ({scatterPoints.length} project{scatterPoints.length === 1 ? '' : 's'})</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th scope="col">Project</th>
                  <th scope="col">Asset type</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="text-right">Annual emissions</th>
                  <th scope="col" className="text-right">Modeled NPV</th>
                </tr>
              </thead>
              <tbody>
                {scatterPoints.map((pt) => (
                  <tr key={pt.id} className="cursor-pointer">
                    <td>
                      <Link to={`/portfolio/${pt.id}`} className="font-medium text-ink hover:text-lime">
                        {pt.name}
                      </Link>
                    </td>
                    <td>{pt.assetType}</td>
                    <td>{pt.status}</td>
                    <td className="tnum text-right">{fmtEmissions(pt.annualEmissions, 1)}</td>
                    <td className={`tnum text-right ${pt.npv < 0 ? 'text-amber' : ''}`}>{fmtUsdM(pt.npv, { sign: true, digits: 1 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-faint">
          <Info size={12} className="mt-0.5 shrink-0" />
          A high-NPV, high-emissions project sits in the lower-right quadrant. The trade-off between modeled value and emissions is one input to the weighted scoring in Scenario Compare and
          Decision Studio — the chart does not decide anything by itself.
        </p>
      </SectionCard>

      {/* Editable factors */}
      <SectionCard
        title="Project emissions factors"
        subtitle="Edit a demo emissions factor between 0 and 2 tCO2e/MWh. Saving updates the project, recalculates its cash flows (carbon cost), refreshes linked decision recommendations and logs the change."
        action={<Badge tone="amber">EDITABLE · VALIDATED RANGE 0–2</Badge>}
      >
        <div className="flex flex-wrap items-end gap-2">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <label htmlFor="em-search" className="sr-only">
              Search projects
            </label>
            <input id="em-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search projects…" className="input h-8 w-[200px] !py-0 !pl-7 text-[12px]" />
          </div>
          <div>
            <label htmlFor="em-asset" className="sr-only">
              Filter by asset type
            </label>
            <select id="em-asset" value={assetFilter} onChange={(e) => setAssetFilter(e.target.value as 'all' | AssetType)} className="input h-8 w-[140px] !py-0 text-[12px]">
              <option value="all">All asset types</option>
              {ASSET_TYPES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="em-status" className="sr-only">
              Filter by status
            </label>
            <select id="em-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="input h-8 w-[140px] !py-0 text-[12px]">
              <option value="all">All projects</option>
              <option value="committed">Committed only</option>
              <option value="proposal">Proposals only</option>
            </select>
          </div>
          {(query !== '' || assetFilter !== 'all' || statusFilter !== 'all') ? (
            <button type="button" onClick={clearFilters} className="h-8 text-[11.5px] font-medium text-sky hover:underline">
              Reset filters
            </button>
          ) : null}
          <span className="ml-auto text-[11px] text-faint">
            Showing {factorRows.length} of {rows.length} projects
          </span>
        </div>

        {factorRows.length === 0 ? (
          <div className="mt-3">
            <EmptyState icon={<Search size={20} />} title="No projects match these filters" body="Reset the filters or search for a different project." action={<Button variant="secondary" size="sm" onClick={clearFilters}>Reset filters</Button>} />
          </div>
        ) : (
          <div className="mt-3 max-h-[520px] overflow-auto rounded-lg border border-line">
            <table className="table-base">
              <thead className="sticky top-0 z-10 bg-panel2">
                <tr>
                  <th scope="col">Project</th>
                  <th scope="col">Type · region</th>
                  <th scope="col" className="text-right">Annual output</th>
                  <th scope="col">Emissions factor (tCO2e/MWh)</th>
                  <th scope="col" className="text-right">Annual emissions</th>
                  <th scope="col" className="text-right">Lifetime emissions</th>
                  <th scope="col" className="text-right">Base NPV</th>
                  <th scope="col" className="text-right"><span className="sr-only">Save</span></th>
                </tr>
              </thead>
              <tbody>
                {factorRows.map((row) => {
                  const p = row.p;
                  const raw = drafts[p.id] ?? String(p.emissionsFactor);
                  const parsed = parseFactor(raw);
                  const invalid = parsed === null;
                  const dirty = !invalid && Math.abs((parsed as number) - p.emissionsFactor) > 1e-9;
                  const effFactor = invalid ? p.emissionsFactor : (parsed as number);
                  const previewAnnual = p.annualOutputMWh * effFactor;
                  const previewLifetime = row.lifetimeOutput * effFactor;
                  const inputId = `factor-${p.id}`;
                  return (
                    <tr key={p.id} className={dirty ? 'bg-amber/[0.05]' : undefined}>
                      <td className="max-w-[200px]">
                        <Link to={`/portfolio/${p.id}`} className="block truncate font-medium text-ink hover:text-lime">
                          {p.name}
                        </Link>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1">
                          <span className="text-[10.5px] text-faint">{p.id.toUpperCase()}</span>
                          {row.committed ? <Badge tone="muted">COMMITTED</Badge> : <Badge tone="amber">PROPOSAL</Badge>}
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-[12px] text-muted">
                        {p.assetType}
                        <span className="block text-[10.5px] text-faint">{p.region}</span>
                      </td>
                      <td className="tnum whitespace-nowrap text-right text-[12px]">{fmtMWh(p.annualOutputMWh)}</td>
                      <td>
                        <div className="flex items-center gap-1.5">
                          <label htmlFor={inputId} className="sr-only">
                            Emissions factor for {p.name}
                          </label>
                          <input
                            id={inputId}
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={FACTOR_MAX}
                            step={0.001}
                            value={raw}
                            onChange={(e) => setDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                            className={`input tnum h-8 w-[86px] !px-2 !py-0 text-right text-[12px] ${invalid ? '!border-rose' : dirty ? '!border-amber' : ''}`}
                            aria-invalid={invalid}
                            aria-describedby={invalid ? `${inputId}-err` : undefined}
                          />
                          <span className="text-[10.5px] text-faint">base {p.emissionsFactor}</span>
                        </div>
                        {invalid ? (
                          <p id={`${inputId}-err`} className="mt-0.5 text-[10.5px] text-rose">
                            Enter a number from 0 to {FACTOR_MAX}
                          </p>
                        ) : dirty ? (
                          <p className="mt-0.5 text-[10.5px] text-amber">Unsaved change</p>
                        ) : null}
                      </td>
                      <td className="tnum whitespace-nowrap text-right text-[12px]">{fmtEmissions(previewAnnual, 1)}</td>
                      <td className="tnum whitespace-nowrap text-right text-[12px] text-muted">{fmtEmissions(previewLifetime, 2)}</td>
                      <td className={`tnum whitespace-nowrap text-right text-[12px] ${row.npv < 0 ? 'text-amber' : ''}`}>{fmtUsdM(row.npv, { sign: true, digits: 1 })}</td>
                      <td className="text-right">
                        <Button variant={dirty ? 'primary' : 'ghost'} size="sm" icon={<Save size={12} />} disabled={!dirty} onClick={() => saveFactor(row)}>
                          Save
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-snug text-faint">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          Emissions factors in this demonstration portfolio are synthetic assumptions, not engineering data. Lifetime emissions scale proportionally with the factor when output is unchanged; a
          zero factor removes the carbon cost line. A zero factor also makes intensity-based graphs read zero for that project — it does not mean the project is zero-emission in reality.
        </p>
      </SectionCard>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="flex items-start gap-1.5 text-[11px] leading-snug text-faint">
          <Factory size={12} className="mt-0.5 shrink-0" />
          Carbon price converts modeled operational emissions into a cost inside the financial engine. See how that changes NPV using the Accelerated Decarbonization template in Scenario Lab.
        </p>
        <Link to="/scenario-lab" className="text-[11.5px] font-medium text-sky hover:underline">
          Open Scenario Lab →
        </Link>
      </div>
    </div>
  );
}

function ScatterTip({ active, payload }: { active?: boolean; payload?: Array<{ payload?: ScatterPoint }> }) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;
  return (
    <div className="rounded-xl border border-line bg-panel3 px-3 py-2 text-[12px] shadow-xl" style={{ boxShadow: 'var(--c-shadow)' }}>
      <p className="font-semibold text-ink">{pt.name}</p>
      <p className="mt-0.5 text-[10.5px] text-faint">
        {pt.assetType} · {pt.region} · {pt.status}
      </p>
      <div className="mt-1.5 space-y-0.5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted">Annual emissions</span>
          <span className="tnum font-medium text-ink">{fmtEmissions(pt.annualEmissions, 1)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted">Modeled NPV</span>
          <span className={`tnum font-medium ${pt.npv < 0 ? 'text-amber' : 'text-ink'}`}>{fmtUsdM(pt.npv, { sign: true, digits: 1 })}</span>
        </div>
      </div>
      <p className="mt-1.5 text-[10px] text-faint">Click to open project</p>
    </div>
  );
}
