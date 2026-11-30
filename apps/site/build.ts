// pnpm build:site — builds the static assets the Worker serves next to the API (ADR-0014):
// bundles widget.js, site.js and panel.js with esbuild, copies apps/site/public and the
// sample data into apps/site/dist, and reports raw and gzip sizes. Fails when widget.js
// is over the 30 KB gzip budget.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

export const WIDGET_GZIP_BUDGET = 30 * 1024;

const here = import.meta.dirname;
const root = join(here, '..', '..');
export const DIST = join(here, 'dist');

/** Files fetched by a first visit to `/` (the page weight). */
export const HOME_FILES = ['index.html', 'site.css', 'widget.js', 'site.js', 'favicon.svg'] as const;

export interface SizeRow {
  readonly file: string;
  readonly raw: number;
  readonly gzip: number;
}

export function sizeOf(file: string): SizeRow {
  const bytes = readFileSync(join(DIST, file));
  return { file, raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [relative(DIST, full).replace(/\\/g, '/')];
  });
}

const kb = (n: number): string => `${(n / 1024).toFixed(1)} KB`;

export async function buildSite(): Promise<{ files: SizeRow[]; home: { raw: number; gzip: number }; widget: SizeRow }> {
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
    .map(sizeOf);
  const widget = files.find((f) => f.file === 'widget.js');
  if (!widget) throw new Error('widget.js was not built.');
  const homeRows = files.filter((f) => (HOME_FILES as readonly string[]).includes(f.file));
  const home = { raw: homeRows.reduce((s, f) => s + f.raw, 0), gzip: homeRows.reduce((s, f) => s + f.gzip, 0) };
  return { files, home, widget };
}

if (import.meta.main) {
  const { files, home, widget } = await buildSite();
  console.log('file'.padEnd(34) + 'raw'.padStart(10) + 'gzip'.padStart(10));
  for (const f of files) console.log(f.file.padEnd(34) + kb(f.raw).padStart(10) + kb(f.gzip).padStart(10));
  console.log(`\nPage weight of / (${HOME_FILES.join(', ')}): ${kb(home.raw)} raw, ${kb(home.gzip)} gzip`);
  console.log(`widget.js: ${kb(widget.gzip)} gzip (budget ${kb(WIDGET_GZIP_BUDGET)})`);
  if (widget.gzip > WIDGET_GZIP_BUDGET) {
    console.error('widget.js is over its 30 KB gzip budget.');
    process.exit(1);
  }
}
