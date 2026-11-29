// Runs a package script against another database without printing its URL:
//   node scripts/with-db.ts NEON_DATABASE_URL db:migrate
//   node scripts/with-db.ts NEON_DATABASE_URL search:debug "How do I exclude my own visits?"
// .env is loaded here; the child gets DATABASE_URL = $NEON_DATABASE_URL in its environment only.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { childEnv, planWithDb } from './lib/with-db.ts';

const root = join(import.meta.dirname, '..');
const envFile = join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
try {
  const plan = planWithDb(process.argv.slice(2), pkg.scripts);
  const result = spawnSync(process.execPath, [join(root, plan.file), ...plan.args], {
    cwd: root,
    stdio: 'inherit',
    env: childEnv(process.env, plan.envName),
  });
  process.exit(result.status ?? 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
