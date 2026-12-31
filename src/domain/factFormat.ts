import type { FactRecord } from '@/types/models';

/** Human-readable value for a fact record, preserving units, ranges and unknowns. */
export function factValueText(f: FactRecord | undefined): string {
  if (!f) return '—';
  const v = f.value;
  if (v === null || v === undefined) return 'Not disclosed';
  if (typeof v === 'number') {
    const digits = Number.isInteger(v) ? 0 : v < 10 ? 2 : 1;
    return `${v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits })}${f.unit && f.unit !== 'index' ? ' ' + f.unit : ''}`;
  }
  if (typeof v === 'string') return v;
  const low = v.low.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const high = v.high.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `${low}–${high}${f.unit && f.unit !== 'index' ? ' ' + f.unit : ''}`;
}

/** True when the fact is a numeric range (e.g. guidance range) rather than a point value. */
export function isRangeFact(f: FactRecord | undefined): boolean {
  return Boolean(f && typeof f.value === 'object' && f.value !== null);
}
