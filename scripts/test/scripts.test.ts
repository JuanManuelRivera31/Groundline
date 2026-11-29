import { describe, expect, it } from 'vitest';
import { childEnv, planWithDb } from '../lib/with-db.ts';
import { missingGenerated, secretsPayload, withSecrets } from '../lib/worker-secrets.ts';

const KEY32 = 'k'.repeat(32);

describe('with-db', () => {
  const scripts = { 'db:migrate': 'node apps/ingest/src/cli/migrate.ts', 'db:up': 'docker compose up -d --wait' };

  it('runs a node package script with its arguments, unchanged', () => {
    expect(planWithDb(['NEON_DATABASE_URL', 'db:migrate', 'a question with spaces'], scripts)).toEqual({
      envName: 'NEON_DATABASE_URL',
      file: 'apps/ingest/src/cli/migrate.ts',
      args: ['a question with spaces'],
    });
  });

  it('refuses unknown or non-node scripts and odd env names', () => {
    expect(() => planWithDb(['NEON_DATABASE_URL', 'nope'], scripts)).toThrow(/No package script/);
    expect(() => planWithDb(['NEON_DATABASE_URL', 'db:up'], scripts)).toThrow(/not a "node/);
    expect(() => planWithDb(['postgres://x', 'db:migrate'], scripts)).toThrow(/Not an environment variable/);
    expect(() => planWithDb([], scripts)).toThrow(/Usage/);
  });

  it('sets DATABASE_URL from the named variable only', () => {
    const env = childEnv({ NEON: ' postgres://u:p@remote/db ', OTHER: '1' }, 'NEON');
    expect(env.DATABASE_URL).toBe('postgres://u:p@remote/db');
    expect(env.OTHER).toBe('1');
    expect(() => childEnv({ NEON: ' ' }, 'NEON')).toThrow(/NEON is not set/);
  });
});

describe('worker-secrets', () => {
  it('finds missing generated secrets, blank counts as missing', () => {
    expect(missingGenerated('GEMINI_API_KEY=x\nADMIN_TOKEN=\n')).toEqual(['IP_HASH_SECRET', 'ADMIN_TOKEN']);
    expect(missingGenerated(`IP_HASH_SECRET=${KEY32}\nADMIN_TOKEN=${KEY32}\n`)).toEqual([]);
  });

  it('fills a blank line or appends, keeping the rest of the file', () => {
    const text = '# comment\nGEMINI_API_KEY=g\nADMIN_TOKEN=\nNEON_DATABASE_URL=postgres://x'; // no trailing newline
    const out = withSecrets(text, { ADMIN_TOKEN: 'aaa_-1', IP_HASH_SECRET: 'bbb' });
    expect(out).toBe('# comment\nGEMINI_API_KEY=g\nADMIN_TOKEN=aaa_-1\nNEON_DATABASE_URL=postgres://x\nIP_HASH_SECRET=bbb\n');
    expect(() => withSecrets('', { ADMIN_TOKEN: 'a b' })).toThrow(/base64url/);
  });

  it('builds the bulk JSON and names keys, never values, in errors', () => {
    const { json, names } = secretsPayload({ GEMINI_API_KEY: 'g', IP_HASH_SECRET: KEY32, ADMIN_TOKEN: KEY32, HANDOFF_WEBHOOK_SECRET: '' });
    expect(names).toEqual(['GEMINI_API_KEY', 'IP_HASH_SECRET', 'ADMIN_TOKEN']);
    expect(JSON.parse(json)).toEqual({ GEMINI_API_KEY: 'g', IP_HASH_SECRET: KEY32, ADMIN_TOKEN: KEY32 });
    expect(secretsPayload({ GEMINI_API_KEY: 'g', IP_HASH_SECRET: KEY32, ADMIN_TOKEN: KEY32, HANDOFF_WEBHOOK_SECRET: 's' }).names).toContain('HANDOFF_WEBHOOK_SECRET');

    expect(() => secretsPayload({ IP_HASH_SECRET: KEY32, ADMIN_TOKEN: KEY32 })).toThrow('GEMINI_API_KEY is missing in .env.');
    let message = '';
    try {
      secretsPayload({ GEMINI_API_KEY: 'g', IP_HASH_SECRET: 'short-secret-value', ADMIN_TOKEN: KEY32 });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe('IP_HASH_SECRET must be at least 32 characters.');
    expect(message).not.toContain('short-secret-value');
  });
});
