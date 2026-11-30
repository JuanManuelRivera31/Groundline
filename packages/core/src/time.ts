const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const PST_OFFSET_MS = -8 * HOUR_MS;
const PDT_OFFSET_MS = -7 * HOUR_MS;

/** Epoch ms of 00:00 UTC on the n-th (1-based) Sunday of a month (0-based). */
function nthSundayUtc(year: number, month: number, n: number): number {
  const first = Date.UTC(year, month, 1);
  const weekday = new Date(first).getUTCDay();
  return first + (((7 - weekday) % 7) + (n - 1) * 7) * DAY_MS;
}

/**
 * UTC offset of America/Los_Angeles at an instant, by the US rules in force since
 * 2007: daylight time from the second Sunday of March at 02:00 PST (10:00 UTC) to
 * the first Sunday of November at 02:00 PDT (09:00 UTC).
 *
 * Arithmetic instead of Intl.DateTimeFormat: on Cloudflare Workers Free (10 ms CPU
 * per request) loading time zone data and formatToParts cost a measurable share of
 * a request (ADR-0013). Equality with Intl over 2007-2060 is a unit test; if the US
 * rules change, that test fails against the updated tz data of the test runtime.
 */
function pacificOffsetMs(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  const dstStart = nthSundayUtc(year, 2, 2) + 10 * HOUR_MS;
  const dstEnd = nthSundayUtc(year, 10, 1) + 9 * HOUR_MS;
  return ms >= dstStart && ms < dstEnd ? PDT_OFFSET_MS : PST_OFFSET_MS;
}

/**
 * Epoch ms of the most recent midnight in America/Los_Angeles.
 * Gemini API requests-per-day quotas reset at midnight Pacific time.
 */
export function pacificDayStart(ms: number): number {
  const offset = pacificOffsetMs(ms);
  const localMidnight = Math.floor((ms + offset) / DAY_MS) * DAY_MS;
  const start = localMidnight - offset;
  // On DST transition days midnight has the offset from before the 02:00 switch.
  const offsetAtStart = pacificOffsetMs(start);
  return offsetAtStart === offset ? start : localMidnight - offsetAtStart;
}

/** Epoch ms of the next midnight in America/Los_Angeles (days are 23-25 h long). */
export function nextPacificDayStart(ms: number): number {
  return pacificDayStart(pacificDayStart(ms) + 25 * HOUR_MS);
}
