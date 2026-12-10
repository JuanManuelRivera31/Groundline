// pnpm vitals --url <base> [--runs 3] [--out data/vitals]
//
// LCP, CLS and FCP of the demo page through the installed Chrome (headless, DevTools protocol,
// no dependency), with the cache disabled:
// - desktop: 1440×900 at DPR 1, no throttling;
// - mobile: 390×844 at DPR 2, Lighthouse's "Slow 4G" DevTools throttling (562.5 ms latency,
//   1474.56 kbps down, 675 kbps up) and a 4× CPU slowdown (ADR-0016 cites the source).
// Values come from buffered PerformanceObserver entries read after the page settles. CLS uses
// session windows (gaps under 1 s, windows up to 5 s). Exits with 1 when any run has CLS ≥ 0.05.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChrome, type CdpPage } from './lib/cdp.ts';

const root = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = (arg('--url') ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const RUNS = Number(arg('--runs') ?? 3);
const OUT = join(root, arg('--out') ?? 'data/vitals');
export const CLS_LIMIT = 0.05;

interface Profile {
  readonly name: 'desktop' | 'mobile';
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly mobile: boolean;
  readonly network: { latency: number; downloadThroughput: number; uploadThroughput: number } | null;
  readonly cpu: number;
}
const KBPS = 1024 / 8; // bytes per second in one kbps, as Lighthouse counts it
const PROFILES: readonly Profile[] = [
  { name: 'desktop', width: 1440, height: 900, scale: 1, mobile: false, network: null, cpu: 1 },
  { name: 'mobile', width: 390, height: 844, scale: 2, mobile: true, network: { latency: 562.5, downloadThroughput: 1474.56 * KBPS, uploadThroughput: 675 * KBPS }, cpu: 4 },
];

interface Run {
  readonly lcpMs: number;
  readonly lcpElement: string;
  readonly cls: number;
  readonly fcpMs: number;
  readonly loadMs: number;
  readonly transferBytes: number;
  readonly fonts: string[];
}

/** Collected in the page: buffered entries survive until read. */
const COLLECT = `(() => new Promise((resolve) => {
  const out = { lcp: 0, lcpElement: '', shifts: [], fcp: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { out.lcp = e.startTime; const el = e.element; out.lcpElement = el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').join('.') : '') : '(none)'; } }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) out.shifts.push([e.startTime, e.value]); }).observe({ type: 'layout-shift', buffered: true });
  const paint = performance.getEntriesByName('first-contentful-paint')[0];
  out.fcp = paint ? paint.startTime : 0;
  out.load = performance.getEntriesByType('navigation')[0]?.loadEventEnd ?? 0;
  out.fonts = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
  setTimeout(() => resolve(out), 200);
}))()`;

/** CLS: the largest session window (shifts less than 1 s apart, at most 5 s long). */
export function clsFromShifts(shifts: readonly (readonly [number, number])[]): number {
  let max = 0;
  let current = 0;
  let start = 0;
  let last = -Infinity;
  for (const [t, v] of shifts) {
    if (t - last < 1000 && t - start < 5000) current += v;
    else {
      current = v;
      start = t;
    }
    last = t;
    max = Math.max(max, current);
  }
  return max;
}

async function measure(page: CdpPage, p: Profile): Promise<Run> {
  await page.send('Network.enable');
  await page.send('Network.setCacheDisabled', { cacheDisabled: true });
  await page.send('Network.emulateNetworkConditions', p.network ? { offline: false, ...p.network } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await page.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
  await page.send('Emulation.setDeviceMetricsOverride', { width: p.width, height: p.height, deviceScaleFactor: p.scale, mobile: p.mobile });
  let bytes = 0;
  const off = page.on('Network.loadingFinished', (e) => {
    bytes += Number(e.encodedDataLength ?? 0);
  });
  const loaded = page.once('Page.loadEventFired', 120_000);
  await page.send('Page.navigate', { url: `${BASE}/` });
  await loaded;
  // Let late work (fonts, the widget's example) finish before reading the entries.
  await new Promise((r) => setTimeout(r, p.network ? 6000 : 2500));
  off();
  const r = await page.eval<{ lcp: number; lcpElement: string; shifts: [number, number][]; fcp: number; load: number; fonts: string[] }>(COLLECT);
  return { lcpMs: Math.round(r.lcp), lcpElement: r.lcpElement, cls: Number(clsFromShifts(r.shifts).toFixed(4)), fcpMs: Math.round(r.fcp), loadMs: Math.round(r.load), transferBytes: bytes, fonts: r.fonts };
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

async function main(): Promise<void> {
  const browser = await launchChrome();
  const results: Record<string, Run[]> = {};
  try {
    for (const p of PROFILES) {
      results[p.name] = [];
      for (let i = 0; i < RUNS; i++) {
        const page = await browser.newPage();
        await page.send('Page.enable');
        await page.send('Runtime.enable');
        results[p.name]?.push(await measure(page, p));
        page.close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`${BASE}/  (${String(RUNS)} runs each, cache disabled)`);
  console.log('profile'.padEnd(10) + 'LCP med'.padStart(10) + 'LCP max'.padStart(10) + 'CLS max'.padStart(10) + 'FCP med'.padStart(10) + 'transfer'.padStart(11) + '  LCP element');
  let failed = false;
  for (const p of PROFILES) {
    const runs = results[p.name] ?? [];
    const cls = Math.max(...runs.map((r) => r.cls));
    if (cls >= CLS_LIMIT) failed = true;
    console.log(
      p.name.padEnd(10) +
        `${String(median(runs.map((r) => r.lcpMs)))} ms`.padStart(10) +
        `${String(Math.max(...runs.map((r) => r.lcpMs)))} ms`.padStart(10) +
        cls.toFixed(4).padStart(10) +
        `${String(median(runs.map((r) => r.fcpMs)))} ms`.padStart(10) +
        `${(median(runs.map((r) => r.transferBytes)) / 1024).toFixed(1)} KB`.padStart(11) +
        `  ${runs[0]?.lcpElement ?? ''}`,
    );
  }
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `vitals-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ base: BASE, when: new Date().toISOString(), profiles: PROFILES, results }, null, 1));
  console.log(`\nWrote ${file}`);
  if (failed) {
    console.error(`CLS is at or over ${String(CLS_LIMIT)} in at least one run.`);
    process.exit(1);
  }
}

if (import.meta.main) await main();
