// pnpm sample:build — writes apps/admin/public/sample-data.json for /sample-dashboard
// from the recorded dev v4 answer runs (synthetic questions; no API, no DB, no test set).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSampleData, type AnswerRun } from './lib/sample-dashboard.ts';

export const SAMPLE_RUNS = ['evals/runs/2026-11-26-answers-v4.json', 'evals/runs/2026-11-26-answers-v4-live.json'] as const;
export const SAMPLE_OUT = 'apps/admin/public/sample-data.json';

const root = join(import.meta.dirname, '..');

export function sampleJson(): string {
  const runs = SAMPLE_RUNS.map((f) => JSON.parse(readFileSync(join(root, f), 'utf8')) as AnswerRun & { set?: string });
  for (const run of runs) {
    if (run.set !== 'dev' || run.records.some((r) => !r.id.startsWith('dev-'))) throw new Error('Only dev questions may feed the sample dashboard.');
  }
  // Titles for retrieved-but-uncited pages (the gap report) come from every recorded
  // dev answer run. Test-set runs are never opened (CLAUDE.md rule 9).
  const titleRuns = readdirSync(join(root, 'evals/runs'))
    .filter((f) => /^\d{4}-\d{2}-\d{2}-answers-.*\.json$/.test(f) && !/test|aggregate|judge/.test(f))
    .map((f) => JSON.parse(readFileSync(join(root, 'evals/runs', f), 'utf8')) as Partial<AnswerRun> & { set?: string })
    .filter((r): r is AnswerRun & { set: string } => r.set === 'dev' && Array.isArray(r.records));
  return JSON.stringify(buildSampleData(runs, SAMPLE_RUNS, titleRuns), null, 1) + '\n';
}

if (import.meta.main) {
  const json = sampleJson();
  writeFileSync(join(root, SAMPLE_OUT), json);
  const data = JSON.parse(json) as { conversations: unknown[]; handoffs: unknown[] };
  console.log(`${SAMPLE_OUT}: ${data.conversations.length} conversations, ${data.handoffs.length} hand-off cases, ${(json.length / 1024).toFixed(1)} KiB`);
}
