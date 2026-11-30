import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import type { QueryResult, QueryResultRow } from 'pg';
import { PgQueries, type BatchStatement, type PgConnection } from '../pg-queries.ts';

/**
 * Workers adapter over Neon's HTTP SQL endpoint (ADR-0002 amendment, ADR-0013).
 * Each statement, and each batch() transaction, is a single fetch: no socket, no
 * TLS or SCRAM handshake inside the isolate, which kept pg + Hyperdrive above the
 * Free plan's 10 ms CPU per request. Results are parsed with node-postgres's type
 * parsers, so rows have the same types as with pg (int8/numeric as strings,
 * timestamptz as Date, jsonb as objects).
 *
 * Interactive transactions are not available over HTTP: withConnection() throws.
 * Only ingestion (syncSource) needs one, and it runs on Node with PgDb.
 */
export class NeonHttpDb extends PgQueries {
  readonly #sql: NeonQueryFunction<false, true>;

  constructor(connectionString: string) {
    super();
    this.#sql = neon(connectionString, { fullResults: true });
  }

  protected async run<R extends QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>> {
    const result = await this.#sql.query(text, values ?? []);
    return result as unknown as QueryResult<R>;
  }

  protected override async batch(statements: readonly BatchStatement[]): Promise<QueryResult[]> {
    const results = await this.#sql.transaction(
      statements.map((st) => this.#sql.query(st.text, st.values ? [...st.values] : [])),
      { isolationLevel: 'ReadCommitted' },
    );
    return results as unknown as QueryResult[];
  }

  protected withConnection<T>(_fn: (connection: PgConnection) => Promise<T>): Promise<T> {
    return Promise.reject(new Error('Interactive transactions are not available over Neon HTTP; run ingestion on Node (PgDb).'));
  }

  /** Nothing to close: there is no connection between statements. */
  close(): Promise<void> {
    return Promise.resolve();
  }
}
