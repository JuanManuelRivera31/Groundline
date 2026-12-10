// pnpm og:image --url <base>
//
// Captures the social preview template (/og/, 1200×630, DPR 1) with the installed Chrome in
// headless mode and writes apps/site/public/og-image.png. Run it against a server for the
// built site (pnpm build:site, then pnpm dev:worker), and run build:site again afterwards
// so the new image is in the assets directory.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChrome } from './lib/cdp.ts';

const args = process.argv.slice(2);
const i = args.indexOf('--url');
const BASE = ((i >= 0 ? args[i + 1] : undefined) ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const OUT = join(import.meta.dirname, '..', 'apps/site/public/og-image.png');
const OG_WIDTH = 1200;
const OG_HEIGHT = 630;

const browser = await launchChrome();
try {
  const page = await browser.newPage();
  await page.send('Page.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: OG_WIDTH, height: OG_HEIGHT, deviceScaleFactor: 1, mobile: false });
  const loaded = page.once('Page.loadEventFired', 30_000);
  await page.send('Page.navigate', { url: `${BASE}/og/` });
  await loaded;
  await page.eval('document.fonts.ready.then(() => true)');
  const fonts = await page.eval<string[]>(`[...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family)`);
  if (!fonts.includes('Geist') || !fonts.includes('Geist Mono')) throw new Error(`Geist did not load: ${fonts.join(', ')}`);
  const shot = await page.send<{ data: string }>('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: OG_WIDTH, height: OG_HEIGHT, scale: 1 } });
  writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
  console.log(`Wrote ${OUT} (${String(OG_WIDTH)}×${String(OG_HEIGHT)})`);
  page.close();
} finally {
  await browser.close();
}
