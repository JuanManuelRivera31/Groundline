// Pure helpers for scripts/worker-secrets.ts (unit-tested in scripts/test).
import { parseEnv } from 'node:util';

/** Secrets the Worker always needs (ADR-0012), and the optional webhook signing key. */
export const REQUIRED_SECRETS = ['GEMINI_API_KEY', 'IP_HASH_SECRET', 'ADMIN_TOKEN'] as const;
export const OPTIONAL_SECRETS = ['HANDOFF_WEBHOOK_SECRET'] as const;
/** Secrets this script may generate when .env lacks them. */
export const GENERATED_SECRETS = ['IP_HASH_SECRET', 'ADMIN_TOKEN'] as const;
const MIN_LENGTH: Readonly<Record<string, number>> = { IP_HASH_SECRET: 32, ADMIN_TOKEN: 32 };

const value = (env: Readonly<Record<string, string | undefined>>, name: string): string => env[name]?.trim() ?? '';

/** The generated secrets that are missing or blank in the .env text. */
export function missingGenerated(envText: string): string[] {
  const env = parseEnv(envText);
  return GENERATED_SECRETS.filter((name) => value(env, name) === '');
}

/**
 * Sets NAME=value for each entry: replaces an existing (blank) NAME= line or
 * appends one. Other lines, comments and order are kept.
 */
export function withSecrets(envText: string, values: Readonly<Record<string, string>>): string {
  let out = envText;
  for (const [name, secret] of Object.entries(values)) {
    if (!/^[\w-]+$/.test(secret)) throw new Error(`Generated value for ${name} must be base64url.`);
    const line = new RegExp(`^${name}=.*$`, 'm');
    if (line.test(out)) out = out.replace(line, `${name}=${secret}`);
    else out = `${out}${out === '' || out.endsWith('\n') ? '' : '\n'}${name}=${secret}\n`;
  }
  return out;
}

/**
 * The JSON that `wrangler secret bulk` reads from stdin. Throws (naming only keys) when invalid.
 * `databaseUrlFrom` names the .env variable whose value becomes the DATABASE_URL secret
 * (e.g. NEON_DATABASE_URL for DB_DRIVER=neon-http).
 */
export function secretsPayload(env: Readonly<Record<string, string | undefined>>, databaseUrlFrom?: string): { json: string; names: string[] } {
  const secrets: Record<string, string> = {};
  for (const name of REQUIRED_SECRETS) {
    const v = value(env, name);
    if (v === '') throw new Error(`${name} is missing in .env.`);
    const min = MIN_LENGTH[name];
    if (min !== undefined && v.length < min) throw new Error(`${name} must be at least ${min} characters.`);
    secrets[name] = v;
  }
  for (const name of OPTIONAL_SECRETS) {
    const v = value(env, name);
    if (v !== '') secrets[name] = v;
  }
  if (databaseUrlFrom !== undefined) {
    const url = value(env, databaseUrlFrom);
    if (!/^postgres(ql)?:\/\//.test(url)) throw new Error(`${databaseUrlFrom} must be a postgres:// or postgresql:// URL.`);
    secrets.DATABASE_URL = url;
  }
  return { json: JSON.stringify(secrets), names: Object.keys(secrets) };
}
