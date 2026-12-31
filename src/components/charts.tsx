import { useMemo } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ScenarioResult, SensitivityRow } from '@/types/models';
import { fmtAxisNumber, fmtUsdM } from '@/domain/format';

export const SERIES_COLORS = ['var(--c-lime)', 'var(--c-sky)', 'var(--c-teal)', 'var(--c-amber)', 'var(--c-rose)', 'var(--c-violet)'];

export const AXIS_PROPS = {
  stroke: 'var(--chart-axis)',
  tick: { fill: 'var(--chart-axis)', fontSize: 11 },
  tickLine: false,
  axisLine: false,
};

export const GRID_PROPS = {
  stroke: 'var(--chart-grid)',
  strokeDasharray: '3 3',
  vertical: false,
};

export interface TooltipEntry {
  name?: string | number;
  value?: number | string | null;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

export interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  format?: (value: number, name: string, entry: TooltipEntry) => string;
  heading?: (label: string | number, payload?: TooltipEntry[]) => string;
}

/** Shared tooltip styled with the app's tokens. Recharts injects active/payload/label. */
export function ChartTooltip({ active, payload, label, format, heading }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-xl border border-line bg-panel3 px-3 py-2 text-[12px] shadow-xl" style={{ boxShadow: 'var(--c-shadow)' }}>
      {label !== undefined && label !== null ? (
        <p className="mb-1 font-semibold text-ink">{heading ? heading(label, payload) : String(label)}</p>
      ) : null}
      <div className="space-y-0.5">
        {payload.map((entry, i) => {
          const name = String(entry.name ?? entry.dataKey ?? '');
          const raw = typeof entry.value === 'number' ? entry.value : Number(entry.value);
          const text = Number.isFinite(raw) && format ? format(raw, name, entry) : String(entry.value ?? '—');
          return (
            <div key={`${name}-${i}`} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted">
                <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: entry.color ?? 'var(--c-muted)' }} />
                {name}
              </span>
              <span className="tnum font-medium text-ink">{text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Year-by-year cash-flow chart with a break-even (zero) reference line. */
export function CashFlowChart({ result, height = 270 }: { result: ScenarioResult; height?: number }) {
  const data = useMemo(
    () =>
      result.years.map((y) => ({
        year: y.calendarYear,
        net: y.netCashFlow,
        cumulativeDiscounted: y.cumulativeDiscountedCashFlow,
        dcf: y.discountedCashFlow,
        revenue: y.revenue,
        opex: y.opex,
        carbon: y.carbonCost,
        operatingYear: y.operatingYear,
      })),
    [result],
  );
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -6 }}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="year" {...AXIS_PROPS} />
          <YAxis {...AXIS_PROPS} tickFormatter={fmtAxisNumber} width={54} />
          <Tooltip
            content={
              <ChartTooltip
                heading={(l) => `Calendar year ${l}`}
                format={(v, name, entry) => {
                  const p = entry.payload ?? {};
                  if (name === 'Net cash flow') return fmtUsdM(v, { sign: true });
                  if (name === 'Cumulative discounted cash flow') return fmtUsdM(v, { sign: true });
                  return fmtUsdM(v, { sign: true });
                }}
              />
            }
          />
          <ReferenceLine y={0} stroke="var(--c-line-strong)" strokeWidth={1.2} />
          <Bar dataKey="net" name="Net cash flow" fill="var(--c-sky)" radius={[2, 2, 0, 0]} maxBarSize={22} isAnimationActive={false} />
          <Line
            type="monotone"
            dataKey="cumulativeDiscounted"
            name="Cumulative discounted cash flow"
            stroke="var(--c-lime)"
            strokeWidth={2.2}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Horizontal tornado bars showing NPV at −20% / +20% for each sensitivity driver. */
export function Tornado({ rows, baseNpv }: { rows: SensitivityRow[]; baseNpv?: number }) {
  if (rows.length === 0) return null;
  const min = Math.min(...rows.map((r) => r.low), baseNpv ?? Infinity);
  const max = Math.max(...rows.map((r) => r.high), baseNpv ?? -Infinity);
  const span = max - min || 1;
  const pos = (v: number) => ((v - min) / span) * 100;
  return (
    <div className="space-y-2.5">
      {rows.map((r) => {
        const lowPos = pos(Math.min(r.low, r.high));
        const highPos = pos(Math.max(r.low, r.high));
        return (
          <div key={r.inputKey} className="grid grid-cols-[minmax(96px,150px)_1fr] items-center gap-3 sm:grid-cols-[170px_1fr]">
            <div className="min-w-0">
              <p className="truncate text-[12.5px] font-medium text-ink" title={r.input}>
                {r.input}
              </p>
              <p className="tnum text-[11px] text-faint">{fmtUsdM(r.swing)} swing</p>
            </div>
            <div className="relative h-6 rounded-md bg-panel2" role="img" aria-label={`${r.input}: low ${fmtUsdM(r.low)}, high ${fmtUsdM(r.high)}`}>
              <div
                className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full"
                style={{ left: `${lowPos}%`, width: `${Math.max(1.5, highPos - lowPos)}%`, background: 'linear-gradient(90deg, var(--c-rose), var(--c-amber) 50%, var(--c-teal))' }}
              />
              {baseNpv !== undefined ? (
                <div className="absolute top-1/2 h-4 w-0.5 -translate-y-1/2 rounded bg-ink" style={{ left: `${pos(baseNpv)}%` }} aria-hidden="true" />
              ) : null}
              <span className="tnum absolute left-1.5 top-1/2 -translate-y-1/2 text-[10.5px] text-muted">{fmtAxisNumber(Math.min(r.low, r.high))}</span>
              <span className="tnum absolute right-1.5 top-1/2 -translate-y-1/2 text-[10.5px] text-muted">{fmtAxisNumber(Math.max(r.low, r.high))}</span>
            </div>
          </div>
        );
      })}
      <div className="flex items-center justify-between text-[10.5px] text-faint">
        <span>← Lower NPV</span>
        <span>Higher NPV →</span>
      </div>
    </div>
  );
}
