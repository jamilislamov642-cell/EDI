import { useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, Calculator, Database, Info, LineChart, RotateCcw, ShieldCheck } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp } from '@/store/AppStore';
import { Badge, Callout, InfoTip, ProvenanceBadge } from '@/components/ui';
import { SectionCard } from '@/components/SectionCard';
import { AXIS_PROPS, ChartTooltip, GRID_PROPS } from '@/components/charts';
import { MARKET_INDICATORS } from '@/domain/bpFacts';
import { fmtNum, fmtPrice, fmtSignedNum, fmtUsdM } from '@/domain/format';
import type { MarketIndicator } from '@/types/models';

/** Published 2026 sensitivity step: Brent and RIM are per USD 1/bbl; Henry Hub and NBP are per USD 0.10/mmBtu. */
function sensitivityStep(ind: MarketIndicator): number {
  return ind.unit === 'USD/bbl' ? 1 : 0.1;
}

export default function MarketIntelligence() {
  const { openEvidence } = useApp();
  const priced = useMemo(() => MARKET_INDICATORS.filter((m) => m.bpPlanPrice !== undefined && m.sensitivityPerUnit !== undefined), []);
  const [inputs, setInputs] = useState<Record<string, string>>(() => Object.fromEntries(priced.map((m) => [m.id, String(m.bpPlanPrice)])));

  const rows = useMemo(() => {
    return priced.map((m) => {
      const plan = m.bpPlanPrice as number;
      const parsed = Number(inputs[m.id]);
      const valid = Number.isFinite(parsed) && parsed >= 0 && inputs[m.id] !== '';
      const hypo = valid ? parsed : plan;
      const delta = hypo - plan;
      const step = sensitivityStep(m);
      const impact = (delta / step) * (m.sensitivityPerUnit as number);
      return { indicator: m, plan, hypo: valid ? parsed : null, valid, delta, impact, step };
    });
  }, [priced, inputs]);

  const anyChanged = rows.some((r) => r.valid && Math.abs(r.delta) > 1e-9);
  const totalAbsImpact = rows.reduce((s, r) => s + Math.abs(r.impact), 0);
  const chartData = rows.map((r) => ({
    name: r.indicator.name.replace(' (RIM)', '').replace(' natural gas', '').replace(' crude', ''),
    id: r.indicator.id,
    impact: Math.round(r.impact),
    delta: r.delta,
  }));

  function reset() {
    setInputs(Object.fromEntries(priced.map((m) => [m.id, String(m.bpPlanPrice)])));
  }

  return (
    <div className="space-y-4">
      <Callout tone="amber" icon={<Database size={17} />} title="No live market data feed is connected">
        <div className="space-y-1.5 text-[12.5px] leading-relaxed">
          <p>
            Spot and forward market observations are <span className="font-semibold text-ink">unavailable</span> in this offline snapshot. EDI never fabricates market prices, so
            every observation cell below reads “Unavailable”. BP’s published <span className="font-semibold text-ink">plan assumptions</span> are shown in a separate column and are
            not spot prices. The what-if inputs are strictly hypothetical and exist only to test understanding of published sensitivities.
          </p>
          <p className="text-[11.5px] text-muted">
            Market indicators would carry <span className="font-semibold text-ink">EXTERNAL MARKET DATA</span> provenance and require a licensed feed. Until one is connected, this
            page stays in explanatory mode and no value is simulated.
          </p>
        </div>
      </Callout>

      {/* Hypothetical price input & sensitivity calculator */}
      <SectionCard
        title="Hypothetical price input and 2026 sensitivity calculator"
        subtitle="Enter a hypothetical price for Brent, Henry Hub, NBP or the refining indicator margin. EDI compares it with BP’s published plan assumption and applies the published 2026 rule of thumb."
        action={<Badge tone="sky">PUBLIC GUIDANCE · 2026 ONLY</Badge>}
      >
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th scope="col">Indicator</th>
                <th scope="col" className="text-right">Spot observation</th>
                <th scope="col" className="text-right">BP plan assumption (2025 real)</th>
                <th scope="col" className="text-right">Hypothetical input</th>
                <th scope="col" className="text-right">Difference vs plan</th>
                <th scope="col" className="text-right">Illustrative 2026 earnings impact</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const m = r.indicator;
                const plan = r.plan;
                const id = `hypo-${m.id}`;
                const invalid = inputs[m.id] !== '' && !r.valid;
                return (
                  <tr key={m.id}>
                    <td>
                      <span className="block font-medium text-ink">{m.name}</span>
                      <span className="mt-0.5 block text-[11px] text-faint">
                        {m.unit} · {m.sensitivityNote}
                      </span>
                    </td>
                    <td className="text-right">
                      <Badge tone="violet">UNAVAILABLE</Badge>
                    </td>
                    <td className="tnum text-right">
                      <span className="font-medium text-ink">{fmtPrice(plan, m.unit.replace('USD/', ''))}</span>
                      <span className="mt-0.5 block text-[10.5px] text-faint">plan, not spot</span>
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <label htmlFor={id} className="sr-only">
                          Hypothetical {m.name} price in {m.unit}
                        </label>
                        <input
                          id={id}
                          type="number"
                          min={0}
                          step={r.step}
                          value={inputs[m.id] ?? ''}
                          onChange={(e) => setInputs((p) => ({ ...p, [m.id]: e.target.value }))}
                          className={`input tnum h-8 w-[96px] !py-0 text-right !text-[12.5px] ${invalid ? '!border-rose' : ''}`}
                          aria-invalid={invalid}
                        />
                        <span className="text-[10.5px] text-faint">{m.unit.replace('USD/', '$/')}</span>
                      </div>
                      {invalid ? <p className="mt-0.5 text-[10.5px] text-rose">Enter a number ≥ 0</p> : null}
                    </td>
                    <td className={`tnum text-right font-medium ${r.delta > 0 ? 'text-teal' : r.delta < 0 ? 'text-amber' : 'text-faint'}`}>
                      {r.valid ? (
                        <>
                          {fmtSignedNum(r.delta, Math.abs(r.delta) < 1 ? 2 : 1)} {m.unit.replace('USD/', '$/')}
                          <span className="mt-0.5 block text-[10.5px] font-normal text-faint">
                            {fmtSignedNum(plan !== 0 ? (r.delta / plan) * 100 : 0, 1)}%
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={`tnum text-right font-semibold ${r.impact > 0 ? 'text-teal' : r.impact < 0 ? 'text-amber' : 'text-faint'}`}>
                      {r.valid ? fmtUsdM(Math.round(r.impact), { sign: true }) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11.5px] leading-snug text-muted">
            {anyChanged ? (
              <>
                Total absolute illustrative 2026 impact across changed inputs: <span className="tnum font-semibold text-ink">{fmtUsdM(Math.round(totalAbsImpact))}</span>. Impacts are
                illustrative arithmetic, not additivity guidance.
              </>
            ) : (
              'All hypothetical inputs currently equal BP’s published plan assumptions, so the illustrative impact is zero.'
            )}
          </p>
          <button type="button" onClick={reset} className="btn btn-secondary btn-sm">
            <RotateCcw size={13} /> Reset to plan assumptions
          </button>
        </div>

        <div className="mt-3 h-[150px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -6 }}>
              <CartesianGrid {...GRID_PROPS} />
              <XAxis dataKey="name" {...AXIS_PROPS} />
              <YAxis {...AXIS_PROPS} tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${fmtNum(v)}`} width={56} />
              <Tooltip content={<ChartTooltip heading={(l) => String(l)} format={(v) => `${fmtSignedNum(v, 0)} · USD m earnings (illustrative)`} />} />
              <ReferenceLine y={0} stroke="var(--c-line-strong)" />
              <Bar dataKey="impact" name="Illustrative 2026 impact" radius={[3, 3, 0, 0]} maxBarSize={46} isAnimationActive={false}>
                {chartData.map((c) => (
                  <Cell key={c.id} fill={c.impact >= 0 ? 'var(--c-teal)' : 'var(--c-amber)'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <Callout tone="amber" icon={<AlertTriangle size={14} />} className="mt-3">
          <div className="space-y-1 text-[11.5px] leading-snug">
            <p className="font-semibold text-ink">Limits of the published sensitivities — read before using these numbers</p>
            <ul className="list-disc space-y-0.5 pl-4">
              <li>The published rules of thumb apply to <span className="font-semibold text-ink">2026 only</span>. They are not a 10-year model and must not be applied to the EDI multi-year scenarios or the BP Financial Decision Lab</li>
              <li>They describe sensitivity of 2026 earnings to a change from BP’s plan assumptions; they are not a forecast, guidance or prediction of actual 2026 outcomes</li>
              <li>Impacts are linear approximations around the plan price and do not capture portfolio effects, hedging, taxes or timing</li>
              <li>Do not add sensitivities across indicators or years as if they were independent — BP publishes each rule of thumb on its own basis</li>
              <li>Fuel is not the same as margin: gas price moves can affect both upstream and downstream earnings in offsetting ways</li>
            </ul>
          </div>
        </Callout>
      </SectionCard>

      {/* Full indicator registry */}
      <SectionCard
        title="Market indicator registry"
        subtitle="Every indicator EDI would display if a licensed feed were connected. Observations stay empty offline."
        action={
          <div className="flex items-center gap-1.5">
            <ProvenanceBadge kind="external-market" />
            <ProvenanceBadge kind="public-guidance" />
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th scope="col">Indicator</th>
                <th scope="col">Category</th>
                <th scope="col">Frequency / lag</th>
                <th scope="col">Source</th>
                <th scope="col">Latest observation</th>
                <th scope="col">Why unavailable</th>
              </tr>
            </thead>
            <tbody>
              {MARKET_INDICATORS.map((m) => (
                <tr key={m.id}>
                  <td>
                    <span className="block font-medium text-ink">{m.name}</span>
                    <span className="text-[11px] text-faint">
                      {m.unit} · {m.id}
                    </span>
                  </td>
                  <td className="text-muted">{m.category}</td>
                  <td className="text-muted">
                    {m.frequency}
                    <span className="block text-[11px] text-faint">Lag: {m.publicationLag}</span>
                  </td>
                  <td>
                    <button type="button" className="text-[11.5px] font-medium text-teal hover:underline" onClick={() => openEvidence({ sourceId: m.sourceId, section: m.name })}>
                      {m.sourceId}
                    </button>
                  </td>
                  <td>
                    <Badge tone="violet">UNAVAILABLE</Badge>
                    {m.bpPlanPrice !== undefined ? (
                      <span className="mt-1 block text-[11px] text-muted">
                        <span className="tnum font-medium text-ink">{m.bpPlanPrice}</span> plan assumption
                        <span className="block text-[10.5px] text-faint">separate from spot · {m.bpPlanPriceNote}</span>
                      </span>
                    ) : null}
                  </td>
                  <td className="max-w-[260px] text-[11.5px] leading-snug text-muted">{m.unavailableReason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-line bg-panel2 p-3">
            <p className="kicker flex items-center gap-1.5">
              <LineChart size={12} /> Why no prices appear
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              Reliable market data requires a licensed or authorized feed with clear timestamps and terms of use. EDI’s offline snapshot contains none, so it leaves observations
              empty rather than showing stale or invented numbers.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-panel2 p-3">
            <p className="kicker flex items-center gap-1.5">
              <Calculator size={12} /> Plan prices are not spot prices
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              The $70/bbl Brent and $2.8/mmBtu Henry Hub figures are BP planning assumptions in 2025 real terms from the 15 Dec 2026 strategy update. They are not market
              observations and EDI never displays them as “current price”.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-panel2 p-3">
            <p className="kicker flex items-center gap-1.5">
              <ShieldCheck size={12} /> Connecting a feed later
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              A production deployment would add an authorized market-data connector through Data Sources, with licence metadata, refresh timestamps and stale-data handling. Until then
              this page remains read-only except for the hypothetical inputs.
            </p>
          </div>
        </div>
      </SectionCard>

      {/* Published rules of thumb */}
      <SectionCard title="Published 2026 sensitivities (source view)" subtitle="From BP guidance for 2026 — shown separately from any hypothetical input" action={<InfoTip content="Sensitivities are BP-published rules of thumb for 2026 only. EDI does not extend them to later years." side="left" wide />}>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {priced.map((m) => (
            <div key={m.id} className="rounded-xl border border-line bg-panel2 p-3">
              <p className="text-[12px] font-semibold text-ink">{m.name}</p>
              <p className="tnum mt-1 text-[18px] font-semibold text-sky">
                {fmtUsdM(m.sensitivityPerUnit as number)} <span className="text-[11.5px] font-medium text-muted">per {m.unit === 'USD/bbl' ? '$1/bbl' : '$0.10/mmBtu'}</span>
              </p>
              <p className="mt-1 text-[11px] leading-snug text-faint">{m.sensitivityNote}</p>
              <div className="mt-1.5 flex items-center gap-1.5">
                <Badge tone="sky">2026 ONLY</Badge>
                <button type="button" className="inline-flex items-center gap-1 text-[11px] font-medium text-teal hover:underline" onClick={() => openEvidence({ sourceId: 'BP_GUIDANCE_2026', section: `${m.name} sensitivity`, period: '2026' })}>
                  <ShieldCheck size={11} /> Evidence
                </button>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-snug text-faint">
          <BarChart3 size={12} className="mt-0.5 shrink-0" />
          The Bar chart above is an EDI illustration of these published sensitivities applied to your hypothetical input. It is labeled as illustrative arithmetic — not a BP
          forecast, not guidance for any actual outcome and not investment advice.
        </p>
      </SectionCard>
    </div>
  );
}
