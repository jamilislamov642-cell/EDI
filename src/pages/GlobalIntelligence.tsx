import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, BarChart3, Compass, Flame, Globe2, Info, Lightbulb, MapPin, Zap } from 'lucide-react';
import { Area, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '@/store/AppStore';
import { useUiPrefs } from '@/store/UiPrefs';
import { Badge, Button, Callout, Meter, ProjectStatusBadge, type Tone } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { AXIS_PROPS, ChartTooltip, GRID_PROPS } from '@/components/charts';
import { fmtAxisNumber, fmtIntensity, fmtMWh, fmtNum, fmtPct, fmtPrice, fmtSignedPct, fmtUsdM } from '@/domain/format';
import { FORECAST_START_YEAR, HORIZON_OPTIONS, MIX_COLORS, REGION_PROFILES, demandForecast, regionInsights, regionOpportunity } from '@/domain/regions';
import { isCommitted, projectBaseResultCached } from '@/domain/portfolio';
import type { RegionId } from '@/types/models';

export default function GlobalIntelligence() {
  const { state, openAssistant } = useApp();
  const { horizon, setHorizon } = useUiPrefs();
  const [searchParams, setSearchParams] = useSearchParams();

  const regionId = (searchParams.get('region') as RegionId | null) ?? 'Europe';
  const region = REGION_PROFILES.find((r) => r.id === regionId) ?? REGION_PROFILES[0];

  const setRegion = (id: RegionId) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('region', id);
      return next;
    });
  };

  const chartData = useMemo(() => {
    return demandForecast(region, horizon).map((p) => ({
      year: p.year,
      historical: p.historical,
      base: p.base,
      high: p.high,
      low: p.low,
      bandLow: p.band ? p.band[0] : null,
      bandSpan: p.band ? p.band[1] - p.band[0] : null,
    }));
  }, [region, horizon]);

  const insights = useMemo(() => regionInsights(region, horizon), [region, horizon]);
  const opportunity = useMemo(() => regionOpportunity(region, state.projects, horizon), [region, state.projects, horizon]);

  const regionProjects = useMemo(
    () => state.projects.filter((p) => p.region === region.id).sort((a, b) => b.capitalCost - a.capitalCost),
    [state.projects, region.id],
  );

  const mixTotal = region.mix.reduce((s, m) => s + m.share, 0);
  const lastHist = region.history[region.history.length - 1];

  return (
    <div className="space-y-4">
      {/* Region selector */}
      <div className="card p-3.5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker flex items-center gap-1.5">
              <Globe2 size={12} /> Global intelligence · 6 regions <Badge tone="lime">DEMO DATA</Badge>
            </p>
            <h2 className="section-title mt-1">Regional demand, mix and project opportunity</h2>
            <p className="mt-0.5 max-w-3xl text-[12px] leading-snug text-muted">
              Demand histories, growth paths, energy mix and price assumptions in this module are synthetic demonstration data. They are not IEA, EIA or BP forecasts and carry no
              external-market provenance.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Link to="/scenario-lab/compare?ids=s01,s02,s03" className="btn btn-secondary btn-sm">
              <BarChart3 size={13} /> Compare scenarios
            </Link>
            <Link to="/scenario-lab" className="btn btn-secondary btn-sm">
              Scenario Lab <ArrowRight size={13} />
            </Link>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Select region">
          {REGION_PROFILES.map((r) => {
            const active = r.id === region.id;
            return (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setRegion(r.id)}
                className={
                  active
                    ? 'rounded-lg border border-[var(--c-lime)]/60 bg-[var(--c-lime-soft)] px-3 py-1.5 text-[12.5px] font-semibold text-lime'
                    : 'rounded-lg border border-line bg-panel2 px-3 py-1.5 text-[12.5px] font-medium text-muted transition-colors hover:border-linestrong hover:text-ink'
                }
              >
                {r.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Region header + horizon */}
      <div className="card p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="kicker flex items-center gap-1.5">
              <MapPin size={12} /> {region.name}
            </p>
            <h2 className="mt-1 text-[20px] font-semibold tracking-tight text-ink">{region.name} power demand outlook</h2>
            <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-muted">{region.description}</p>
          </div>
          <div className="shrink-0">
            <p className="label mb-1">Forecast horizon</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Forecast horizon">
              {HORIZON_OPTIONS.map((y) => (
                <button
                  key={y}
                  type="button"
                  aria-pressed={horizon === y}
                  onClick={() => setHorizon(y)}
                  className={
                    horizon === y
                      ? 'tnum rounded-lg border border-[var(--c-lime)]/60 bg-[var(--c-lime-soft)] px-2.5 py-1.5 text-[12px] font-semibold text-lime'
                      : 'tnum rounded-lg border border-line bg-panel2 px-2.5 py-1.5 text-[12px] font-medium text-muted transition-colors hover:text-ink'
                  }
                >
                  {y}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-faint">Shared with the top-bar horizon selector.</p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label={`Historical ${lastHist.year}`} value={`${fmtNum(lastHist.demandTWh)} TWh`} note="Demo history" />
          <Stat label={`Base ${horizon}`} value={`${fmtNum(insights.baseDemandTWh)} TWh`} note={`${fmtSignedPct(insights.baseGrowthPct)} vs ${lastHist.year}`} tone="lime" />
          <Stat label={`High ${horizon}`} value={`${fmtNum(insights.highDemandTWh)} TWh`} note={`${fmtSignedPct(insights.highVsBasePct)} vs base`} tone="sky" />
          <Stat label={`Low ${horizon}`} value={`${fmtNum(insights.lowDemandTWh)} TWh`} note={`${fmtSignedPct(insights.lowVsBasePct)} vs base`} tone="sky" />
          <Stat label="Base growth rate" value={`${fmtPct(insights.baseCagr)} / yr`} note={`High ${fmtPct(region.growth.high)} · Low ${fmtPct(region.growth.low)} paths`} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Demand chart */}
        <SectionCard
          className="xl:col-span-2"
          title={`${region.name} · demand forecast to ${horizon}`}
          subtitle="Historical series (2019–2025) followed by base, high and low synthetic paths with a shaded high–low band. Forecast begins in 2026."
          action={<Badge tone="amber">MODEL ESTIMATE · DEMO</Badge>}
        >
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 10, bottom: 0, left: -4 }}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="year" {...AXIS_PROPS} interval={3} />
                <YAxis {...AXIS_PROPS} tickFormatter={(v: number) => `${fmtAxisNumber(v)}`} width={52} />
                <Tooltip
                  content={
                    <ChartTooltip
                      heading={(l) => `${region.name} · ${l}`}
                      format={(v, name) => {
                        if (name === 'High–low band') return '';
                        return `${fmtNum(v)} TWh`;
                      }}
                    />
                  }
                />
                <Legend wrapperStyle={{ fontSize: 11, color: 'var(--c-muted)' }} />
                <ReferenceLine
                  x={FORECAST_START_YEAR}
                  stroke="var(--c-amber)"
                  strokeDasharray="4 3"
                  label={{ value: 'Forecast start 2026', position: 'insideTopLeft', fill: 'var(--c-amber)', fontSize: 10 }}
                />
                <Area type="monotone" dataKey="bandLow" stackId="band" stroke="none" fill="transparent" legendType="none" name="Low bound" isAnimationActive={false} />
                <Area type="monotone" dataKey="bandSpan" stackId="band" stroke="none" fill="var(--c-sky)" fillOpacity={0.14} name="High–low band" isAnimationActive={false} />
                <Line type="monotone" dataKey="high" name="High path" stroke="var(--c-sky)" strokeWidth={1.6} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="low" name="Low path" stroke="var(--c-sky)" strokeWidth={1.6} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="base" name="Base path" stroke="var(--c-lime)" strokeWidth={2.6} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="historical" name="Historical" stroke="var(--c-teal)" strokeWidth={2.4} dot={{ r: 2.2, fill: 'var(--c-teal)' }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] leading-snug text-faint">
            Synthetic series: base grows at {(region.growth.base * 100).toFixed(2)}% per year; high and low paths diverge around the base. Chart height fits the shared horizon; use the
            region tabs to switch markets.
          </p>
        </SectionCard>

        {/* Computed insights */}
        <SectionCard
          title="Computed insights"
          subtitle="Calculated from the synthetic paths for the selected horizon"
          action={<Lightbulb size={15} className="text-amber" />}
        >
          <ul className="space-y-2.5">
            {insights.statements.map((s, i) => (
              <li key={i} className="rounded-xl border border-line bg-panel2 p-3 text-[12.5px] leading-relaxed text-ink/90">
                {s}
              </li>
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-line bg-panel2 px-3 py-2">
              <p className="kicker">Capacity gap</p>
              <p className="tnum mt-0.5 text-[16px] font-semibold text-ink">{fmtNum(region.capacityGapGW)} GW</p>
              <p className="text-[10.5px] text-faint">Illustrative build need to {horizon}</p>
            </div>
            <div className="rounded-lg border border-line bg-panel2 px-3 py-2">
              <p className="kicker">Opportunity score</p>
              <p className="tnum mt-0.5 text-[16px] font-semibold text-ink">{opportunity.opportunityScore}/100</p>
              <Meter value={opportunity.opportunityScore / 100} tone="lime" label="Regional opportunity score" height={4} />
            </div>
          </div>
          <Callout tone="amber" icon={<Info size={14} />} className="mt-3">
            <span className="text-[11.5px] leading-snug">
              Statements are generated from the synthetic assumptions on this page. They are <span className="font-semibold text-ink">model estimates on demo data</span>, not
              external forecasts or BP guidance.
            </span>
          </Callout>
          <Button size="sm" variant="secondary" className="mt-3 w-full" icon={<Compass size={13} />} onClick={() => openAssistant(`What is the ${region.name} demand outlook to ${horizon}?`)}>
            Ask the Energy Analyst about {region.shortName}
          </Button>
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Energy mix */}
        <SectionCard title="Energy mix" subtitle="Share of electricity generation — synthetic current mix" action={<Badge tone="lime">DEMO DATA</Badge>}>
          <div className="flex flex-col items-center gap-3 sm:flex-row lg:flex-col">
            <div className="h-[190px] w-[190px] shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={region.mix} dataKey="share" nameKey="source" innerRadius={52} outerRadius={86} paddingAngle={1.5} stroke="var(--c-panel)" strokeWidth={2} isAnimationActive={false}>
                    {region.mix.map((m) => (
                      <Cell key={m.source} fill={MIX_COLORS[m.source] ?? '#9AAAC0'} />
                    ))}
                  </Pie>
                  <Tooltip content={<ChartTooltip format={(v) => `${v}% of generation`} />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="grid w-full flex-1 grid-cols-2 gap-x-4 gap-y-1.5">
              {region.mix.map((m) => (
                <li key={m.source} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="flex items-center gap-2 text-muted">
                    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: MIX_COLORS[m.source] ?? '#9AAAC0' }} />
                    {m.source}
                  </span>
                  <span className="tnum font-medium text-ink">{fmtPct(m.share / mixTotal, 0)}</span>
                </li>
              ))}
            </ul>
          </div>
        </SectionCard>

        {/* Price assumptions */}
        <SectionCard title="Price assumptions" subtitle="Illustrative planning assumptions used for regional screening — not market prices" action={<Badge tone="amber">MODEL ASSUMPTION</Badge>}>
          <div className="space-y-2.5">
            <PriceRow icon={<Zap size={14} />} label="Power price" value={fmtPrice(region.priceAssumptions.powerUsdPerMWh, 'MWh')} note="Assumed levelised wholesale power price for screening." />
            <PriceRow icon={<Flame size={14} />} label="Gas price" value={fmtPrice(region.priceAssumptions.gasUsdPerMmBtu, 'MMBtu')} note="Assumed delivered gas price." />
            <PriceRow icon={<Globe2 size={14} />} label="Carbon price" value={fmtPrice(region.priceAssumptions.carbonUsdPerT, 'tCO2e')} note="Assumed carbon price used in modeled opex." />
          </div>
          <div className="mt-3 rounded-lg border border-line bg-panel2 px-3 py-2">
            <p className="kicker mb-1">Structural drivers</p>
            <ul className="list-disc space-y-0.5 pl-4 text-[12px] leading-snug text-muted">
              {region.drivers.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </div>
          <p className="mt-2 text-[11px] leading-snug text-faint">
            These are EDI demonstration assumptions. Live market observations are not available offline and are never fabricated — see Market Intelligence.
          </p>
        </SectionCard>

        {/* Regional opportunity */}
        <SectionCard title="Regional opportunity" subtitle="Demonstration pipeline located in this region" action={<Badge tone="lime">DEMO DATA</Badge>}>
          <p className="text-[12.5px] leading-relaxed text-ink/90">{opportunity.statement}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <MiniStat label="Projects" value={`${opportunity.projectCount}`} note={`${opportunity.committedCount} committed`} />
            <MiniStat label="Pipeline capital" value={fmtUsdM(opportunity.pipelineCapital)} note="All demo projects" />
            <MiniStat label="Committed capital" value={fmtUsdM(opportunity.committedCapital)} note="Excludes proposals" />
            <MiniStat label="Modeled NPV" value={fmtUsdM(opportunity.modeledNpv)} note="Committed, base case" />
          </div>
          <div className="mt-3">
            <p className="kicker mb-1.5">Projects in {region.name}</p>
            {regionProjects.length === 0 ? (
              <p className="rounded-lg border border-line bg-panel2 p-3 text-[12px] text-faint">No demonstration projects are located in this region. Create one from Portfolio.</p>
            ) : (
              <ul className="space-y-1.5">
                {regionProjects.map((p) => (
                  <li key={p.id}>
                    <Link to={`/portfolio/${p.id}`} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-panel2 px-2.5 py-2 transition-colors hover:border-linestrong">
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-ink">{p.name}</span>
                        <span className="block text-[11px] text-faint">
                          {p.assetType} · {p.id.toUpperCase()} · {isCommitted(p) ? `NPV ${fmtUsdM(projectBaseResultCached(p).npv)}` : 'Proposal (pipeline)'}
                        </span>
                      </span>
                      <ProjectStatusBadge status={p.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

function Stat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: Tone }) {
  return (
    <div className="rounded-xl border border-line bg-panel2 px-3 py-2.5">
      <p className="kicker">{label}</p>
      <p className="tnum mt-0.5 text-[19px] font-semibold leading-tight text-ink">{value}</p>
      <p className={tone === 'lime' ? 'tnum text-[11px] text-lime' : tone === 'sky' ? 'tnum text-[11px] text-sky' : 'tnum text-[11px] text-muted'}>{note}</p>
    </div>
  );
}

function PriceRow({ icon, label, value, note }: { icon: React.ReactNode; label: string; value: string; note: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-line bg-panel2 px-3 py-2.5">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--c-sky-soft)] text-sky">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12.5px] font-medium text-ink">{label}</p>
          <p className="tnum text-[13px] font-semibold text-ink">{value}</p>
        </div>
        <p className="mt-0.5 text-[11px] leading-snug text-faint">{note}</p>
      </div>
    </div>
  );
}

function MiniStat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-lg border border-line bg-panel2 px-2.5 py-2">
      <p className="kicker">{label}</p>
      <p className="tnum mt-0.5 text-[15px] font-semibold text-ink">{value}</p>
      <p className="text-[10.5px] text-faint">{note}</p>
    </div>
  );
}
