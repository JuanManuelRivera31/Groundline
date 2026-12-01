import { describe, expect, it } from 'vitest';
import { nextPacificDayStart, pacificDayStart } from '../src/time.ts';

// The previous Intl-based implementation, kept as the reference: the arithmetic
// version must return exactly the same instants.
const wallClock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function pacificWallSeconds(ms: number): number {
  let seconds = 0;
  for (const part of wallClock.formatToParts(new Date(ms))) {
    if (part.type === 'hour') seconds += Number(part.value) * 3600;
    else if (part.type === 'minute') seconds += Number(part.value) * 60;
    else if (part.type === 'second') seconds += Number(part.value);
  }
  return seconds;
}
function referenceDayStart(ms: number): number {
  let candidate = ms - (((ms % 1000) + 1000) % 1000) - pacificWallSeconds(ms) * 1000;
  for (let i = 0; i < 3; i++) {
    const wall = pacificWallSeconds(candidate);
    if (wall === 0) return candidate;
    candidate -= (wall >= 43_200 ? wall - 86_400 : wall) * 1000;
  }
  return candidate;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;

describe('pacificDayStart', () => {
  it('matches the Intl reference every hour (at a varying minute and ms) from 2007 to 2060', () => {
    const mismatches: string[] = [];
    for (let t = Date.UTC(2007, 0, 1); t < Date.UTC(2061, 0, 1); t += HOUR) {
      const ms = t + ((t / HOUR) % 60) * 60_000 + ((t / HOUR) % 997);
      if (pacificDayStart(ms) !== referenceDayStart(ms)) mismatches.push(new Date(ms).toISOString());
    }
    expect(mismatches).toEqual([]);
    // ~470,000 Intl reference calls: about 4 s alone, more inside the parallel suite.
  }, 30_000);

  it('matches every 5 minutes around each DST switch and at the exact switch instants', () => {
    const mismatches: string[] = [];
    for (let year = 2007; year <= 2060; year++) {
      for (const month of [2, 10]) {
        const first = Date.UTC(year, month, 1);
        const sunday = first + (((7 - new Date(first).getUTCDay()) % 7) + (month === 2 ? 7 : 0)) * DAY;
        const instants: number[] = [];
        for (let ms = sunday - DAY; ms < sunday + 2 * DAY; ms += 5 * 60_000) instants.push(ms);
        // The switch itself (10:00 UTC in March, 09:00 UTC in November) and 1 ms either side.
        const at = sunday + (month === 2 ? 10 : 9) * HOUR;
        instants.push(at - 1, at, at + 1);
        for (const ms of instants) if (pacificDayStart(ms) !== referenceDayStart(ms)) mismatches.push(new Date(ms).toISOString());
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('gives 23, 24 and 25 hour days', () => {
    expect(nextPacificDayStart(Date.UTC(2026, 2, 8, 12)) - pacificDayStart(Date.UTC(2026, 2, 8, 12))).toBe(23 * HOUR);
    expect(nextPacificDayStart(Date.UTC(2026, 10, 1, 12)) - pacificDayStart(Date.UTC(2026, 10, 1, 12))).toBe(25 * HOUR);
    expect(nextPacificDayStart(Date.UTC(2026, 10, 30, 12)) - pacificDayStart(Date.UTC(2026, 10, 30, 12))).toBe(24 * HOUR);
    expect(new Date(pacificDayStart(Date.UTC(2026, 10, 30, 4, 30))).toISOString()).toBe('2026-11-29T08:00:00.000Z');
  });
});
