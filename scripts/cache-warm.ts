// pnpm cache:warm --url <base> [--dry-run] [--refresh [--refresh-days 7]]
//
// Pre-warms the demo's answer cache (ADR-0017) with the chips of the deployed page:
// it looks them up (POST /v1/admin/cache/lookup) and asks /v1/ask only for those without a
// fresh entry, at most 6, 22 s apart for the per-IP limit. A chip answered by the fallback
// model is reported as "not cached (fallback)"; a failure stops the run. Nothing is retried:
// run it again another day. --refresh also re-asks, with the admin token and the refresh
// header, the chips whose entry expires within --refresh-days (default 7), replacing the
// entry only when the new answer is cacheable. --dry-run only looks up.
//
// ADMIN_TOKEN comes from .env and is never printed. Each ask counts against the per-IP
// limit (3 a minute, 15 a UTC day). The report is written to data/cache-warm/.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { warmChips } from './lib/cache-warm.ts';

const root = join(import.meta.dirname, '..');
const envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { values } = parseArgs({
  strict: true,
  options: {
    url: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    refresh: { type: 'boolean', default: false },
    'refresh-days': { type: 'string', default: '7' },
  },
});

async function main(): Promise<void> {
  const base = values.url?.replace(/\/+$/, '');
  if (!base) throw new Error('Usage: pnpm cache:warm --url <base> [--dry-run] [--refresh [--refresh-days 7]]');
  const adminToken = process.env.ADMIN_TOKEN?.trim() ?? '';
  if (adminToken.length < 32) throw new Error('ADMIN_TOKEN (at least 32 characters) is missing in .env.');
  const refreshDays = Number(values['refresh-days']);
  if (!Number.isInteger(refreshDays) || refreshDays < 1 || refreshDays > 30) throw new Error('--refresh-days must be an integer from 1 to 30.');

  const report = await warmChips(
    {
      base,
      adminToken,
      fetch: (url, init = {}) => fetch(url, { ...init, headers: { 'user-agent': 'groundline-cache-warm/1.0', ...(init.headers as Record<string, string> | undefined) } }),
      sleep: (ms) => sleep(ms),
      log: (line) => {
        console.log(line);
      },
      now: () => Date.now(),
    },
    { dryRun: values['dry-run'], refresh: values.refresh, refreshDays },
  );
  const dir = join(root, 'data/cache-warm');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${report.at.replace(/[:.]/g, '-')}${values['dry-run'] ? '-dry-run' : ''}.json`);
  writeFileSync(file, JSON.stringify(report, null, 1));
  console.log(`Report: ${file}`);
  if (report.chips.some((c) => c.outcome.startsWith('failed') || c.outcome.startsWith('kept (failed'))) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
