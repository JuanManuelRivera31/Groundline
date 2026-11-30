// `pnpm worker:secrets [--check]`: uploads the Worker secrets from .env with
// `wrangler secret bulk`, reading JSON from stdin, so no value is ever on the
// command line, in a file or on screen. IP_HASH_SECRET and ADMIN_TOKEN are
// generated (32 random bytes, base64url) and written to .env when missing.
// --database-url-from <ENV_NAME> also uploads that variable as the DATABASE_URL secret
// (DB_DRIVER=neon-http). --check only validates and lists the secret names. Wrangler authenticates with
// CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID from .env (no wrangler login).
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { missingGenerated, secretsPayload, withSecrets } from './lib/worker-secrets.ts';
import { runWrangler } from './wrangler.ts';

const root = join(import.meta.dirname, '..');
const envFile = join(root, '.env');
const check = process.argv.includes('--check');
const fromIndex = process.argv.indexOf('--database-url-from');
const databaseUrlFrom = fromIndex >= 0 ? process.argv[fromIndex + 1] : undefined;

try {
  let envText = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const missing = missingGenerated(envText);
  if (missing.length > 0 && !check) {
    envText = withSecrets(envText, Object.fromEntries(missing.map((name) => [name, randomBytes(32).toString('base64url')])));
    writeFileSync(envFile, envText, 'utf8');
    console.log(`Generated in .env: ${missing.join(', ')}`);
  }
  if (fromIndex >= 0 && !databaseUrlFrom) throw new Error('--database-url-from needs an environment variable name.');
  const { json, names } = secretsPayload(parseEnv(envText), databaseUrlFrom);
  console.log(`Secrets: ${names.join(', ')}`);
  if (check) process.exit(0);

  // Credentials from .env (scripts/wrangler.ts); the secrets go in on stdin only.
  const { code } = await runWrangler(['secret', 'bulk'], { input: json });
  process.exit(code);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
