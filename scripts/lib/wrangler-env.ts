// Pure helpers for scripts/wrangler.ts and scripts/worker-secrets.ts (unit-tested in scripts/test).

/** Cloudflare credentials wrangler reads from its environment (no `wrangler login`). */
export const CLOUDFLARE_VARS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'] as const;

/**
 * The environment for a wrangler child process: the parent environment plus only
 * the Cloudflare credentials from .env (never the Gemini key or database URLs).
 */
export function wranglerEnv(
  parent: Readonly<Record<string, string | undefined>>,
  dotenv: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...parent, WRANGLER_SEND_METRICS: 'false' };
  for (const name of CLOUDFLARE_VARS) {
    const value = dotenv[name]?.trim() ?? parent[name]?.trim() ?? '';
    if (value === '') throw new Error(`${name} is missing in .env.`);
    env[name] = value;
  }
  return env;
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** Masks the given secret values and any e-mail address in wrangler output. */
export function scrubOutput(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join('***');
  return out.replace(EMAIL, '<email>');
}
