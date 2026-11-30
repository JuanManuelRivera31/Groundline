import { neonConfig } from '@neondatabase/serverless';
import { ClientDb, NeonHttpDb } from '@groundline/db/workers';
import { describe, expect, it } from 'vitest';
import worker, { storeFactory } from '../src/worker.ts';
import { IP_SECRET } from './harness.ts';

/** Collects waitUntil promises like the Workers runtime does. */
function executionContext() {
  const tasks: Promise<unknown>[] = [];
  return { ctx: { waitUntil: (p: Promise<unknown>) => tasks.push(p), passThroughOnException: () => undefined, props: {} }, settle: () => Promise.allSettled(tasks) };
}

// Port 1 on loopback refuses at once: the DB is "down" without any network access.
const DOWN_DB = 'postgres://u:p@127.0.0.1:1/none';

describe('Workers entry point', () => {
  it('refuses to start without IP_HASH_SECRET and says nothing about the reason to the client', async () => {
    const { ctx } = executionContext();
    const res = await worker.fetch(new Request('https://api.test/v1/health'), { DATABASE_URL: DOWN_DB }, ctx);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: 'misconfigured', message: 'The service is not configured.' } });
  });

  it('serves the shared app with a per-request ClientDb and closes it through waitUntil', async () => {
    const { ctx, settle } = executionContext();
    const env = { IP_HASH_SECRET: IP_SECRET, DATABASE_URL: DOWN_DB };
    const res = await worker.fetch(new Request('https://api.test/v1/health'), env, ctx);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', db: 'error' });
    await settle();
  });

  it('validates the body before touching the database', async () => {
    const { ctx, settle } = executionContext();
    const env = { IP_HASH_SECRET: IP_SECRET, DATABASE_URL: DOWN_DB };
    const req = new Request('https://api.test/v1/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"question": 7}' });
    const res = await worker.fetch(req, env, ctx);
    expect(res.status).toBe(400);
    await settle();
  });

  it('runs retention from the scheduled handler and logs a failure instead of throwing', async () => {
    const { ctx, settle } = executionContext();
    const lines: string[] = [];
    const original = console.log;
    console.log = (line: string) => lines.push(line);
    try {
      worker.scheduled({}, { IP_HASH_SECRET: IP_SECRET, DATABASE_URL: DOWN_DB }, ctx);
      await settle();
    } finally {
      console.log = original;
    }
    expect(lines.some((l) => l.includes('"event":"retention_failed"'))).toBe(true);
  });

  it('picks the database adapter from DB_DRIVER', () => {
    expect(storeFactory({}, { DATABASE_URL: DOWN_DB })()).toBeInstanceOf(ClientDb);
    expect(storeFactory({ HYPERDRIVE: { connectionString: DOWN_DB } }, { DB_DRIVER: 'pg' })()).toBeInstanceOf(ClientDb);
    expect(storeFactory({}, { DB_DRIVER: 'neon-http', DATABASE_URL: 'postgresql://u:p@ep-x.us-east-1.aws.neon.tech/db' })()).toBeInstanceOf(NeonHttpDb);
    expect(() => storeFactory({}, { DB_DRIVER: 'neon-http' })).toThrow(/needs the DATABASE_URL secret/);
    expect(() => storeFactory({}, { DB_DRIVER: 'mysql', DATABASE_URL: DOWN_DB })).toThrow(/DB_DRIVER must be/);
    expect(() => storeFactory({}, {})).toThrow(/No database/);
  });

  it('with DB_DRIVER=neon-http, each statement is one fetch to the Neon HTTP endpoint', async () => {
    const calls: { url: string; body: unknown; connection: string | null }[] = [];
    const previous: unknown = neonConfig.fetchFunction;
    neonConfig.fetchFunction = (url: string, init: RequestInit) => {
      calls.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : null, connection: new Headers(init.headers).get('Neon-Connection-String') });
      return Promise.resolve(Response.json({ command: 'SELECT', rowCount: 1, fields: [{ name: '?column?', dataTypeID: 23 }], rows: [['1']] }));
    };
    try {
      const { ctx, settle } = executionContext();
      const url = 'postgresql://u:p@ep-worker-test.us-east-1.aws.neon.tech/neondb';
      const res = await worker.fetch(new Request('https://api.test/v1/health'), { IP_HASH_SECRET: IP_SECRET, DB_DRIVER: 'neon-http', DATABASE_URL: url }, ctx);
      expect(await res.json()).toEqual({ status: 'ok', db: 'ok' });
      await settle();
      // The driver posts to Neon's regional SQL API and adds its own application_name.
      expect(calls.map((c) => ({ url: c.url, body: c.body }))).toEqual([{ url: 'https://api.us-east-1.aws.neon.tech/sql', body: { query: 'SELECT 1', params: [] } }]);
      expect(calls[0]?.connection?.startsWith(`${url}?application_name=`)).toBe(true);
    } finally {
      neonConfig.fetchFunction = previous;
    }
  });
});
