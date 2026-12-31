// Formatting helpers. Financial figures are stored in USD millions unless a function name says otherwise.

export function fmtNum(n: number | null | undefined, digits = 0): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** USD millions -> "$1,250m" or "$2.85bn" */
export function fmtUsdM(m: number | null | undefined, opts: { sign?: boolean; digits?: number } = {}): string {
  if (m == null || !Number.isFinite(m)) return '—';
  const sign = opts.sign && m > 0 ? '+' : m < 0 ? '−' : '';
  const abs = Math.abs(m);
  if (abs >= 1000) {
    const digits = opts.digits ?? 2;
    return `${sign}$${(abs / 1000).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}bn`;
  }
  const digits = opts.digits ?? 0;
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}m`;
}

/** USD millions -> "$8.458bn" with fixed digits (used for BP disclosed USD million figures) */
export function fmtUsdBnFromM(m: number, digits = 3): string {
  if (!Number.isFinite(m)) return '—';
  const sign = m < 0 ? '−' : '';
  return `${sign}$${(Math.abs(m) / 1000).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}bn`;
}

export function fmtUsd(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '—';
  const sign = n < 0 ? '−' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** decimal 0.08 -> "8.0%" */
export function fmtPct(rate: number | null | undefined, digits = 1): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${(rate * 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

export function fmtSignedPct(rate: number | null | undefined, digits = 1): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  const pct = rate * 100;
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
  return `${sign}${Math.abs(pct).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

export function fmtSignedNum(n: number, digits = 1, suffix = ''): string {
  if (!Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${sign}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}${suffix}`;
}

/** MWh -> "4.60 TWh" / "910 GWh" / "420 MWh" */
export function fmtMWh(mwh: number | null | undefined, digits?: number): string {
  if (mwh == null || !Number.isFinite(mwh)) return '—';
  const abs = Math.abs(mwh);
  const sign = mwh < 0 ? '−' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(digits ?? 2)} TWh`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(digits ?? 0)} GWh`;
  return `${sign}${abs.toFixed(digits ?? 0)} MWh`;
}

export function fmtVolume(value: number, unit: string, digits = 2): string {
  if (unit === 'MWh') return fmtMWh(value);
  if (!Number.isFinite(value)) return '—';
  return `${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unit}`;
}

/** tCO2e -> "34.3 MtCO2e" / "612 ktCO2e" / "150 tCO2e" */
export function fmtEmissions(t: number | null | undefined, digits?: number): string {
  if (t == null || !Number.isFinite(t)) return '—';
  const abs = Math.abs(t);
  const sign = t < 0 ? '−' : '';
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(digits ?? 2)} MtCO2e`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(digits ?? 1)} ktCO2e`;
  return `${sign}${abs.toFixed(digits ?? 0)} tCO2e`;
}

export function fmtIntensity(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const digits = Math.abs(value) >= 1 ? 2 : 3;
  return `${value.toFixed(digits)} tCO2e/${unit}`;
}

export function fmtPrice(value: number, unit: string): string {
  if (!Number.isFinite(value)) return '—';
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: Math.abs(value) < 10 ? 2 : 2, maximumFractionDigits: 2 })}/${unit}`;
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

export function fmtRelativeTime(iso: string, now: Date = new Date('2026-12-28T12:00:00Z')): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diff = now.getTime() - t;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return fmtDate(iso);
}

export function fmtAxisNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1000) return `${(n / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  return `${n}`;
}

export function titleCase(s: string): string {
  return s.replace(/(^|[\s-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
}
