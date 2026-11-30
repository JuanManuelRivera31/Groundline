import type { Status } from './source.ts';

export const STATUS_LABELS: Readonly<Record<Status, string>> = {
  answered: 'Answered',
  insufficient: "I don't know",
  handoff: 'Hand-off',
  declined: 'Declined',
  unavailable: 'Unavailable',
  articles_only: 'Articles only',
  region_blocked: 'Region blocked',
};

/**
 * Categorical series colours, one fixed slot per status (never by rank). They are
 * the first seven slots of the dataviz reference palette, in its validated order
 * (adjacent CVD ΔE ≥ 11.8, normal-vision ΔE ≥ 20.5 on white). Four slots are under
 * 3:1 on white, so every chart has a legend and the daily table beside it.
 */
export const STATUS_COLORS: Readonly<Record<Status, string>> = {
  answered: '#257de0',
  insufficient: '#f47230',
  handoff: '#00b894',
  declined: '#f2a600',
  unavailable: '#ee7fac',
  articles_only: '#008a17',
  region_blocked: '#6a4ce2',
};

export function statusLabel(status: string): string {
  return (STATUS_LABELS as Readonly<Record<string, string>>)[status] ?? status;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 26" from "2026-11-26". */
export function shortDay(day: string): string {
  const [, m, d] = day.split('-');
  return `${MONTHS[Number(m) - 1] ?? m ?? ''} ${String(Number(d))}`;
}

/** "Nov 26, 14:05 UTC" from an ISO timestamp. */
export function utcTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${MONTHS[d.getUTCMonth()] ?? ''} ${String(d.getUTCDate())}, ${hh}:${mm} UTC`;
}

export function seconds(ms: number | null): string {
  return ms === null ? '—' : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

export function percent(x: number | null, digits = 0): string {
  return x === null ? '—' : `${(x * 100).toFixed(digits)}%`;
}

export function integer(n: number): string {
  return n.toLocaleString('en-US');
}

export function usd(n: number | null): string {
  if (n === null) return '—';
  return n === 0 ? '$0' : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function similarity(x: number | null): string {
  return x === null ? '—' : x.toFixed(3);
}
