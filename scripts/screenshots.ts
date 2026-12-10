// pnpm screenshots --url <base> [--live [--live-limit 5]] [--skip-dashboard] [--out docs/screenshots]
//
// Desktop (1440×900) and mobile (390×844) captures of the demo page, every widget
// state and the sample dashboard, through the installed Chrome in headless mode.
//
// --live asks the deployed API real questions: at most --live-limit (default 5) of chips
// 1, 3, 4, 5, 6 in that order, spaced for the 3-per-minute limit, plus one real hand-off on
// chip 3. Their responses are merged into data/screenshots/live-responses.json (states not
// asked keep their earlier recording) and replayed for every other capture, so the mobile
// run and the states not asked live call nothing. States that cannot be produced on demand (unavailable,
// articles_only, region_blocked, the 1102 page, 429) are fixtures built from the API's and
// the engine's own messages, and their files are named "fixture".
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UNAVAILABLE_MESSAGES } from '../packages/core/src/index.ts';
import { API_MESSAGES } from '../apps/api/src/messages.ts';
import { launchChrome, type CdpPage } from './lib/cdp.ts';

const root = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = (arg('--url') ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const OUT = join(root, arg('--out') ?? 'docs/screenshots');
const LIVE = args.includes('--live');
const LIVE_FILE = join(root, 'data/screenshots/live-responses.json');
const LIVE_LIMIT = Math.min(5, Number(arg('--live-limit') ?? 5));
const SKIP_DASHBOARD = args.includes('--skip-dashboard');
const LIVE_SPACING_MS = 22_000;

interface Viewport {
  readonly name: 'desktop' | 'mobile';
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly mobile: boolean;
}
const DESKTOP: Viewport = { name: 'desktop', width: 1440, height: 900, scale: 1, mobile: false };
const MOBILE: Viewport = { name: 'mobile', width: 390, height: 844, scale: 2, mobile: true };

interface Recorded {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}
type Fixtures = Partial<Record<'ask' | 'handoff', Recorded>>;

const CONV = '7d1e2f3a-4b5c-4d6e-8f70-81920a1b2c3d';
const json = (body: unknown, status = 200): Recorded => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const askBody = (status: string, answer: string, extra: Record<string, unknown> = {}): Recorded =>
  json({ conversation_id: CONV, status, answer, sources: [], articles: [], handoff_offered: false, lang: 'en', ...extra });
const HANDOFF_OK = json({ handoff_id: CONV, conversation_id: CONV, notified: false, message: API_MESSAGES.handoffDemo.en }, 201);

const ARTICLES = [
  { title: 'Excluding your own visits', url: 'https://plausible.io/docs/excluding' },
  { title: 'Block your own visits with localStorage', url: 'https://plausible.io/docs/excluding-localstorage' },
];
const FIXTURES: Record<string, Fixtures> = {
  'unavailable-fixture': {
    ask: askBody('unavailable', [UNAVAILABLE_MESSAGES.withArticles.en, ...ARTICLES.map((a) => `- ${a.title}: ${a.url}`)].join('\n'), { articles: ARTICLES, handoff_offered: true }),
    handoff: HANDOFF_OK,
  },
  'articles-only-fixture': {
    ask: askBody('articles_only', [API_MESSAGES.articlesOnly.en, ...ARTICLES.map((a) => `- ${a.title}: ${a.url}`)].join('\n'), { articles: ARTICLES, handoff_offered: true }),
  },
  'region-blocked-fixture': { ask: askBody('region_blocked', API_MESSAGES.regionBlocked.en) },
  'cloudflare-1102-fixture': {
    ask: {
      status: 503,
      contentType: 'text/html; charset=UTF-8',
      body: '<!DOCTYPE html><html><head><title>Worker exceeded resource limits</title></head><body><h1>Error 1102</h1><p>Worker exceeded resource limits</p></body></html>',
    },
  },
  'rate-limited-fixture': { ask: json({ error: { code: 'rate_limited', message: API_MESSAGES.rateLimitedMinute.en, retry_after_sec: 41 } }, 429) },
};

/** The live states: chip index → state name. Chip 2 (the second answer) is not asked live. */
const LIVE_STATES: readonly (readonly [number, string])[] = [
  [0, 'answered'],
  [2, 'insufficient'],
  [3, 'handoff'],
  [4, 'declined'],
  [5, 'injection'],
];

function save(name: string, data: string): void {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `${name}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  console.log(`  ${name}.png`);
}

async function setViewport(page: CdpPage, v: Viewport): Promise<void> {
  await page.send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: v.mobile });
}

async function open(page: CdpPage, path: string): Promise<void> {
  const loaded = page.once('Page.loadEventFired', 30_000);
  await page.send('Page.navigate', { url: BASE + path });
  await loaded;
  await new Promise((r) => setTimeout(r, 300));
}

/** The whole page at DPR 1 (Chrome repeats tiles past ~16k device pixels), cut at `maxHeight` CSS pixels. */
async function fullPage(page: CdpPage, name: string, maxHeight = 16000): Promise<void> {
  const v = await page.eval<{ w: number; h: number }>('({ w: innerWidth, h: innerHeight })');
  await page.send('Emulation.setDeviceMetricsOverride', { width: v.w, height: v.h, deviceScaleFactor: 1, mobile: v.w < 700 });
  await new Promise((r) => setTimeout(r, 300));
  const m = await page.send<{ cssContentSize: { width: number; height: number } }>('Page.getLayoutMetrics');
  m.cssContentSize.height = Math.min(m.cssContentSize.height, maxHeight);
  const shot = await page.send<{ data: string }>('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: m.cssContentSize.width, height: m.cssContentSize.height, scale: 1 },
  });
  save(name, shot.data);
}

async function element(page: CdpPage, name: string, selector: string, pad = 16): Promise<void> {
  const r = await page.eval<{ x: number; y: number; w: number; h: number }>(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const b = el.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; })()`,
  );
  const shot = await page.send<{ data: string }>('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.w + pad * 2, height: r.h + pad * 2, scale: 1 },
  });
  save(name, shot.data);
}

/** Routes /v1/* through fixtures (replay) or records the real responses (live). */
async function intercept(page: CdpPage, mode: { fixtures: Fixtures } | { record: Record<string, Recorded> }): Promise<() => void> {
  const stage = 'fixtures' in mode ? 'Request' : 'Response';
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/v1/*', requestStage: stage }] });
  return page.on('Fetch.requestPaused', (p) => {
    void (async () => {
      const requestId = p.requestId as string;
      const url = (p.request as { url: string }).url;
      const kind = url.endsWith('/v1/ask') ? 'ask' : url.endsWith('/v1/handoff') ? 'handoff' : null;
      if ('fixtures' in mode) {
        const f = kind ? mode.fixtures[kind] : undefined;
        if (!f) return page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        return page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: f.status,
          responseHeaders: [{ name: 'content-type', value: f.contentType }, ...(f.status === 429 ? [{ name: 'retry-after', value: '41' }] : [])],
          body: Buffer.from(f.body).toString('base64'),
        });
      }
      const status = p.responseStatusCode as number;
      const headers = (p.responseHeaders as { name: string; value: string }[] | undefined) ?? [];
      const body = await page.send<{ body: string; base64Encoded: boolean }>('Fetch.getResponseBody', { requestId });
      const text = body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body;
      if (kind) mode.record[kind] = { status, contentType: headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '', body: text };
      return page.send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: headers, body: Buffer.from(text).toString('base64') });
    })().catch((e: unknown) => {
      console.error('intercept:', e instanceof Error ? e.message : e);
    });
  });
}

const CHAT = `document.querySelector('groundline-chat')`;

async function widgetState(page: CdpPage, v: Viewport, name: string, chip: number, opts: { hoverSource?: boolean; human?: boolean } = {}): Promise<void> {
  await open(page, '/');
  await page.waitFor(`${CHAT}?.shadowRoot?.querySelector('.example')`);
  // Taller chat for the capture, so a whole answer fits without scrolling.
  await page.eval(`${CHAT}.style.setProperty('--gl-height', '${v.mobile ? '760px' : '820px'}')`);
  await page.eval(`document.querySelectorAll('button.chip')[${String(chip)}].click()`);
  // The recorded example goes away with the first question; then wait for the real turn.
  await page.waitFor(`!${CHAT}.shadowRoot.querySelector('.example') && ${CHAT}.shadowRoot.querySelector('article.turn:not(.loading)')`, 40_000);
  await page.eval(`(() => { const r = ${CHAT}.shadowRoot; const log = r.querySelector('[role=log]'); const t = r.querySelector('article.turn'); log.scrollTop = Math.max(0, t.offsetTop - 70); })()`);
  if (opts.human) {
    await page.eval(`${CHAT}.shadowRoot.querySelector('.human button').click()`);
    await page.waitFor(`${CHAT}.shadowRoot.querySelector('.human [role=status]').textContent.length > 0`, 20_000);
  }
  await page.eval(`${CHAT}.scrollIntoView({ block: 'center' })`);
  const target = 'groundline-chat';
  await element(page, `widget-${name}-${v.name}`, target);
  if (opts.hoverSource) {
    // A second capture with the pointer on the first source, showing its verbatim quote.
    const pt = await page.eval<{ x: number; y: number } | null>(
      `(() => { const a = ${CHAT}.shadowRoot.querySelector('.refs li a'); if (!a) return null; const b = a.getBoundingClientRect(); return { x: b.left + 12, y: b.top + b.height / 2 }; })()`,
    );
    if (pt) {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
      await new Promise((r) => setTimeout(r, 200));
      await element(page, `widget-${name}-quote-${v.name}`, target);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    }
  }
}

async function homePage(page: CdpPage, v: Viewport): Promise<number> {
  let bytes = 0;
  await page.send('Network.enable');
  await page.send('Network.setCacheDisabled', { cacheDisabled: true });
  const off = page.on('Network.loadingFinished', (p) => {
    bytes += Number(p.encodedDataLength ?? 0);
  });
  await setViewport(page, v);
  await open(page, '/');
  await page.waitFor(`${CHAT}?.shadowRoot?.querySelector('.example')`);
  await new Promise((r) => setTimeout(r, 500));
  off();
  await page.send('Network.setCacheDisabled', { cacheDisabled: false });
  const fold = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  save(`home-fold-${v.name}`, fold.data);
  await element(page, `widget-example-${v.name}`, 'groundline-chat');
  await fullPage(page, `home-${v.name}`);
  return bytes;
}

async function sampleDashboard(page: CdpPage, v: Viewport): Promise<void> {
  await setViewport(page, v);
  await open(page, '/sample-dashboard/');
  await page.waitFor(`document.querySelector('.panel-app tbody tr')`);
  const tabs = v.mobile ? ['conversations', 'usage'] : ['conversations', 'handoffs', 'gaps', 'usage'];
  for (const tab of tabs) {
    await page.eval(`document.getElementById('tab-${tab}').click()`);
    await page.waitFor(`document.getElementById('panel-view').getAttribute('aria-busy') === 'false' && !document.getElementById('panel-view').textContent.startsWith('Loading')`);
    if (tab === 'conversations') {
      await page.eval(`[...document.querySelectorAll('.row-toggle')].find((b) => b.closest('tr').textContent.includes('Answered'))?.click()`);
    }
    await new Promise((r) => setTimeout(r, 300));
    await fullPage(page, `sample-dashboard-${tab}-${v.name}`, v.mobile ? 2600 : 3400);
  }
}

async function main(): Promise<void> {
  const browser = await launchChrome();
  const report: Record<string, unknown> = { base: BASE, when: new Date().toISOString() };
  try {
    const page = await browser.newPage();
    await page.send('Page.enable');
    await page.send('Runtime.enable');

    console.log('Home page');
    for (const v of [DESKTOP, MOBILE]) report[`home_transfer_bytes_${v.name}`] = await homePage(page, v);

    const live: Record<string, Fixtures> = existsSync(LIVE_FILE) ? (JSON.parse(readFileSync(LIVE_FILE, 'utf8')) as Record<string, Fixtures>) : {};
    const askedLive = new Set<string>();
    if (LIVE) {
      console.log(`Live questions (at most ${String(LIVE_LIMIT)}, ${String(LIVE_SPACING_MS / 1000)} s apart)`);
      await setViewport(page, DESKTOP);
      for (const [i, [chip, state]] of LIVE_STATES.slice(0, LIVE_LIMIT).entries()) {
        if (i > 0) await new Promise((r) => setTimeout(r, LIVE_SPACING_MS));
        const record: Record<string, Recorded> = {};
        const off = await intercept(page, { record });
        await widgetState(page, DESKTOP, state, chip, { hoverSource: state === 'answered', human: state === 'insufficient' });
        off();
        await page.send('Fetch.disable');
        live[state] = record;
        askedLive.add(state);
        const status = record.ask ? (JSON.parse(record.ask.body) as { status?: string }).status : 'none';
        console.log(`    ${state}: HTTP ${String(record.ask?.status)} status ${String(status)}${record.handoff ? `, hand-off HTTP ${String(record.handoff.status)}` : ''}`);
      }
      mkdirSync(join(root, 'data/screenshots'), { recursive: true });
      writeFileSync(LIVE_FILE, JSON.stringify(live, null, 1));
    }

    console.log('Widget states');
    const chipOf = new Map(LIVE_STATES.map(([chip, state]) => [state, chip]));
    report.asked_live = [...askedLive];
    for (const v of [DESKTOP, MOBILE]) {
      await setViewport(page, v);
      for (const [state, fixtures] of Object.entries(live)) {
        if (v === DESKTOP && askedLive.has(state)) continue; // captured live above
        const off = await intercept(page, { fixtures });
        await widgetState(page, v, `${state}-replay`, chipOf.get(state) ?? 0, { hoverSource: state === 'answered', human: state === 'insufficient' });
        off();
        await page.send('Fetch.disable');
      }
    }
    for (const v of [DESKTOP, MOBILE]) {
      await setViewport(page, v);
      for (const [state, fixtures] of Object.entries(FIXTURES)) {
        const off = await intercept(page, { fixtures });
        await widgetState(page, v, state, 0, { human: state === 'unavailable-fixture' || state === 'cloudflare-1102-fixture' });
        off();
        await page.send('Fetch.disable');
      }
    }

    if (!SKIP_DASHBOARD) {
      console.log('Sample dashboard');
      for (const v of [DESKTOP, MOBILE]) await sampleDashboard(page, v);
    }
    page.close();
  } finally {
    await browser.close();
  }
  mkdirSync(join(root, 'data/screenshots'), { recursive: true });
  writeFileSync(join(root, 'data/screenshots/report.json'), JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report));
}

await main();
