// pnpm build:site — builds the static assets the Worker serves next to the API (ADR-0014):
// bundles widget.js, site.js and panel.js with esbuild, copies apps/site/public and the
// sample data into apps/site/dist, and reports raw and gzip sizes. Fails when widget.js
// is over its 30 KB gzip budget or the first visit to / is over 150 KB (ADR-0016).
import { build } from 'esbuild';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

export const WIDGET_GZIP_BUDGET = 30 * 1024;
export const PAGE_BUDGET = 150 * 1024;

const here = import.meta.dirname;
const root = join(here, '..', '..');
export const DIST = join(here, 'dist');

export interface SizeRow {
  readonly file: string;
  readonly raw: number;
  readonly gzip: number;
  /** What the network carries: gzip for text, the raw bytes for formats that are already compressed. */
  readonly transfer: number;
}

const COMPRESSED = /\.(woff2|png)$/;

export function sizeOf(file: string, dir: string = DIST): SizeRow {
  const bytes = readFileSync(join(dir, file));
  const gzip = gzipSync(bytes, { level: 9 }).length;
  return { file, raw: bytes.length, gzip, transfer: COMPRESSED.test(file) ? bytes.length : gzip };
}

/**
 * Files fetched by a first visit to `/`: the page, every same-origin `<link href>` and
 * `<script src>` in it, and every `url(/…)` in its stylesheets (the fonts).
 */
export function homeFiles(dir: string = DIST): string[] {
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  const refs = new Set<string>(['index.html']);
  for (const m of html.matchAll(/<(?:link|script)\b[^>]*?\s(?:href|src)="\/([^"#?]+)"/g)) if (m[1]) refs.add(m[1]);
  for (const css of [...refs].filter((f) => f.endsWith('.css'))) {
    for (const m of readFileSync(join(dir, css), 'utf8').matchAll(/url\(\/([^)"']+)\)/g)) if (m[1]) refs.add(m[1]);
  }
  return [...refs];
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [relative(DIST, full).replace(/\\/g, '/')];
  });
}

const kb = (n: number): string => `${(n / 1024).toFixed(1)} KB`;

export async function buildSite(): Promise<{ files: SizeRow[]; home: { files: string[]; raw: number; transfer: number }; widget: SizeRow }> {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });
  cpSync(join(here, 'public'), DIST, { recursive: true });
  mkdirSync(join(DIST, 'sample-dashboard'), { recursive: true });
  cpSync(join(root, 'apps/admin/public/sample-data.json'), join(DIST, 'sample-dashboard/data.json'));

  await build({
    entryPoints: {
      widget: join(root, 'apps/widget/src/embed.ts'),
      site: join(here, 'src/site.ts'),
      panel: join(root, 'apps/admin/src/entry.ts'),
    },
    outdir: DIST,
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2022', 'chrome111', 'firefox111', 'safari16.4'],
    platform: 'browser',
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'warning',
  });

  const files = walk(DIST)
    .filter((f) => !f.endsWith('.map'))
    .sort()
    .map((f) => sizeOf(f));
  const widget = files.find((f) => f.file === 'widget.js');
  if (!widget) throw new Error('widget.js was not built.');
  const homeList = homeFiles();
  const homeRows = homeList.map((f) => sizeOf(f));
  const home = { files: homeList, raw: homeRows.reduce((s, f) => s + f.raw, 0), transfer: homeRows.reduce((s, f) => s + f.transfer, 0) };
  return { files, home, widget };
}

if (import.meta.main) {
  const { files, home, widget } = await buildSite();
  console.log('file'.padEnd(40) + 'raw'.padStart(10) + 'gzip'.padStart(10) + 'transfer'.padStart(10));
  for (const f of files) console.log(f.file.padEnd(40) + kb(f.raw).padStart(10) + kb(f.gzip).padStart(10) + kb(f.transfer).padStart(10));
  console.log(`\nFirst visit to / (${home.files.join(', ')}): ${kb(home.raw)} raw, ${kb(home.transfer)} transferred (text as gzip, fonts as is; budget ${kb(PAGE_BUDGET)})`);
  console.log(`widget.js: ${kb(widget.gzip)} gzip (budget ${kb(WIDGET_GZIP_BUDGET)})`);
  if (widget.gzip > WIDGET_GZIP_BUDGET) {
    console.error('widget.js is over its 30 KB gzip budget.');
    process.exit(1);
  }
  if (home.transfer > PAGE_BUDGET) {
    console.error('The first visit to / is over its 150 KB budget.');
    process.exit(1);
  }
}
