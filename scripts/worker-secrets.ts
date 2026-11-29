// `pnpm worker:secrets [--check]`: uploads the Worker secrets from .env with
// `wrangler secret bulk`, reading JSON from stdin, so no value is ever on the
// command line, in a file or on screen. IP_HASH_SECRET and ADMIN_TOKEN are
// generated (32 random bytes, base64url) and written to .env when missing.
// --check only validates and lists the secret names.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { missingGenerated, secretsPayload, withSecrets } from './lib/worker-secrets.ts';

const root = join(import.meta.dirname, '..');
const apiDir = join(root, 'apps', 'api');
const envFile = join(root, '.env');
const check = process.argv.includes('--check');

try {
  let envText = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const missing = missingGenerated(envText);
  if (missing.length > 0 && !check) {
    envText = withSecrets(envText, Object.fromEntries(missing.map((name) => [name, randomBytes(32).toString('base64url')])));
    writeFileSync(envFile, envText, 'utf8');
    console.log(`Generated in .env: ${missing.join(', ')}`);
  }
  const { json, names } = secretsPayload(parseEnv(envText));
  console.log(`Secrets: ${names.join(', ')}`);
  if (check) process.exit(0);

  const wrangler = join(createRequire(join(apiDir, 'package.json')).resolve('wrangler/package.json'), '..', 'bin', 'wrangler.js');
  const result = spawnSync(process.execPath, [wrangler, 'secret', 'bulk'], { cwd: apiDir, input: json, stdio: ['pipe', 'inherit', 'inherit'] });
  process.exit(result.status ?? 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
