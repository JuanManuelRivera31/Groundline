import { neonConfig } from '@neondatabase/serverless';
import pg from 'pg';

/**
 * A stand-in for Neon's HTTP SQL endpoint, installed as the driver's fetchFunction,
 * that runs each request on a local Postgres. No network: the driver's fetch never
 * leaves the process. It mirrors the wire format of @neondatabase/serverless 1.x
 * (src/http/index.ts): the driver posts {query, params} or {queries: [...]} with
 * Neon-Raw-Text-Output and Neon-Array-Mode set, and parses raw text rows itself
 * with node-postgres's type parsers, using each field's dataTypeID.
 */

interface WireQuery {
  readonly query: string;
  readonly params?: unknown[];
}

const RAW_TEXT = { getTypeParser: () => (value: string) => value };
const ISOLATION: Readonly<Record<string, string>> = {
  ReadUncommitted: 'READ UNCOMMITTED',
  ReadCommitted: 'READ COMMITTED',
  RepeatableRead: 'REPEATABLE READ',
  Serializable: 'SERIALIZABLE',
};

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function execute(client: pg.PoolClient, q: WireQuery): Promise<unknown> {
  const r = await client.query({ text: q.query, values: q.params ?? [], rowMode: 'array', types: RAW_TEXT });
  return {
    command: r.command,
    rowCount: r.rowCount,
    fields: r.fields.map((f) => ({
      name: f.name,
      dataTypeID: f.dataTypeID,
      tableID: f.tableID,
      columnID: f.columnID,
      dataTypeSize: f.dataTypeSize,
      dataTypeModifier: f.dataTypeModifier,
      format: 'text',
    })),
    rows: r.rows as unknown[][],
    rowAsArray: true,
  };
}

export interface FakeNeonHttp {
  /** HTTP requests the driver made (one per statement or batch). */
  readonly requests: { readonly batch: boolean; readonly statements: number }[];
  restore(): Promise<void>;
}

export function installFakeNeonHttp(targetUrl: string): FakeNeonHttp {
  const pool = new pg.Pool({ connectionString: targetUrl, max: 8 });
  const previous: unknown = neonConfig.fetchFunction;
  const requests: { batch: boolean; statements: number }[] = [];

  neonConfig.fetchFunction = async (_url: string, init: RequestInit): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (headers.get('Neon-Raw-Text-Output') !== 'true' || headers.get('Neon-Array-Mode') !== 'true') {
      return jsonResponse(400, { message: 'fake: expected raw text, array mode' });
    }
    if (!headers.get('Neon-Connection-String')) return jsonResponse(400, { message: 'fake: missing connection string' });
    if (typeof init.body !== 'string') return jsonResponse(400, { message: 'fake: expected a JSON string body' });
    const body = JSON.parse(init.body) as WireQuery | { queries: WireQuery[] };
    const client = await pool.connect();
    try {
      if ('queries' in body) {
        requests.push({ batch: true, statements: body.queries.length });
        const level = ISOLATION[headers.get('Neon-Batch-Isolation-Level') ?? 'ReadCommitted'] ?? 'READ COMMITTED';
        const readOnly = headers.get('Neon-Batch-Read-Only') === 'true' ? ' READ ONLY' : '';
        await client.query(`BEGIN ISOLATION LEVEL ${level}${readOnly}`);
        try {
          const results: unknown[] = [];
          for (const q of body.queries) results.push(await execute(client, q));
          await client.query('COMMIT');
          return jsonResponse(200, { results });
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      }
      requests.push({ batch: false, statements: 1 });
      return jsonResponse(200, await execute(client, body));
    } catch (error) {
      const e = error as { message?: string; code?: string };
      return jsonResponse(400, { message: e.message ?? 'error', code: e.code });
    } finally {
      client.release();
    }
  };

  return {
    requests,
    restore: async () => {
      neonConfig.fetchFunction = previous;
      await pool.end();
    },
  };
}

/** Any syntactically valid Neon-style URL: the fake ignores it and runs on targetUrl. */
export const FAKE_NEON_URL = 'postgresql://fake_user:fake_password@ep-fake-123456.us-east-1.aws.neon.tech/neondb?sslmode=require';
