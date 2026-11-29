import { existsSync } from 'node:fs';
import { parseConfig, type AppConfig } from '@groundline/core';
import { ENV_FILE } from './paths.ts';

/** Loads .env (if present) into process.env and parses the app config. */
export function loadConfig(): AppConfig {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  return parseConfig(process.env);
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Connection string safe to print. Local URLs keep user, host and database and
 * mask the password. Remote URLs (Neon, ...) print only `<scheme>//***@<remote>/<db>`:
 * the host carries the provider's endpoint id and the query may carry options.
 */
export function redactDatabaseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!LOCAL_HOSTS.has(parsed.hostname)) return `${parsed.protocol}//***@<remote>${parsed.pathname}`;
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '<unparseable DATABASE_URL>';
  }
}

/** Replaces the user, password and host of `url` in `text` (e.g. a driver error message) with ***. */
export function scrubDatabaseUrl(text: string, url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return text;
  }
  let out = text.split(url).join('***');
  for (const part of [decodeURIComponent(parsed.password), parsed.password, parsed.hostname, decodeURIComponent(parsed.username)]) {
    if (part.length >= 4 && !LOCAL_HOSTS.has(part)) out = out.split(part).join('***');
  }
  return out;
}
