import { parseArgs } from 'node:util';
import { copyCorpus } from '@groundline/db/node';
import { loadConfig, redactDatabaseUrl, scrubDatabaseUrl } from '../env.ts';
import { errorMessage } from '../runtime.ts';

const USAGE = 'Usage: pnpm db:copy --to-env <ENV_NAME> [--batch 200]\n' +
  '  Copies sources, documents, chunks and embedding_cache from DATABASE_URL (default: the local\n' +
  '  Docker Postgres) to the database whose URL is in the environment variable ENV_NAME (read from\n' +
  '  .env, never from the command line). The target must be migrated and empty. No API calls.';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { 'to-env': { type: 'string' }, batch: { type: 'string', default: '200' }, help: { type: 'boolean' } },
    strict: true,
  });
  const envName = values['to-env'];
  if (values.help || !envName) {
    console.log(USAGE);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const config = loadConfig();
  const targetUrl = process.env[envName]?.trim();
  if (!targetUrl) throw new Error(`${envName} is not set (put it in .env).`);
  if (targetUrl === config.databaseUrl) throw new Error('Source and target are the same database.');

  console.log(`Copying corpus ${redactDatabaseUrl(config.databaseUrl)} -> ${redactDatabaseUrl(targetUrl)}`);
  const report = await copyCorpus(config.databaseUrl, targetUrl, {
    batchSize: Number(values.batch),
    onProgress: (table, rows) => {
      if (rows % 1000 === 0) console.log(`  ${table}: ${rows} rows`);
    },
  }).catch((error: unknown) => {
    // Driver errors can name the host; never print any part of the target URL.
    throw new Error(scrubDatabaseUrl(errorMessage(error), targetUrl));
  });
  for (const c of report.copied) console.log(`  copied ${c.table}: ${c.rows}`);
  console.log('\nTable            source rows  target rows  digest');
  report.source.forEach((s, i) => {
    const t = report.target[i];
    const same = t?.rows === s.rows && t.md5 === s.md5;
    console.log(`  ${s.table.padEnd(16)} ${String(s.rows).padStart(10)} ${String(t?.rows ?? '-').padStart(12)}  ${same ? 'match' : 'MISMATCH'} (${s.md5.slice(0, 12)})`);
  });
  if (!report.matches) {
    console.error('\nThe target does not match the source.');
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
