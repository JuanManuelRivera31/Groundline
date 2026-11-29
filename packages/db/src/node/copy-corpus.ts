import pg from 'pg';

/**
 * Copies the embedded corpus (sources, documents, chunks, embedding_cache) from
 * one Postgres to another, e.g. the local Docker database to Neon, without any
 * embedding API call. Ids are kept (OVERRIDING SYSTEM VALUE) and the identity
 * sequences moved past them, so later ingests on the target behave as on the source.
 * The target must already be migrated and its corpus tables must be empty.
 */

interface TableSpec {
  readonly name: string;
  readonly columns: readonly string[];
  /** Keyset column, compared and ordered byte-wise (COLLATE "C" for text) so both sides agree. */
  readonly order: string;
  readonly identity: boolean;
  /** Row text folded into the digest, in `order`. */
  readonly digestRow: string;
}

export const CORPUS_TABLES: readonly TableSpec[] = [
  {
    name: 'sources',
    columns: ['id', 'key', 'name', 'repo_url', 'base_url', 'license', 'pinned_commit', 'created_at', 'updated_at'],
    order: 'id',
    identity: true,
    digestRow: "id::text || ':' || key || ':' || pinned_commit",
  },
  {
    name: 'documents',
    columns: ['id', 'source_id', 'path', 'url', 'title', 'content_hash', 'commit_sha', 'created_at', 'updated_at'],
    order: 'id',
    identity: true,
    digestRow: "id::text || ':' || source_id::text || ':' || url || ':' || content_hash",
  },
  {
    // tsv is a generated column: the target computes it again.
    name: 'chunks',
    columns: ['id', 'document_id', 'ord', 'heading_path', 'anchor', 'url', 'content', 'tokens', 'content_hash', 'embedding', 'embedding_model', 'created_at', 'updated_at'],
    order: 'id',
    identity: true,
    digestRow: "id::text || ':' || document_id::text || ':' || content_hash || ':' || md5(content) || ':' || coalesce(embedding::text, '')",
  },
  {
    name: 'embedding_cache',
    columns: ['key', 'model', 'dimensions', 'task_type', 'embedding', 'created_at'],
    order: 'key COLLATE "C"',
    identity: false,
    digestRow: "key || ':' || model || ':' || dimensions::text || ':' || task_type || ':' || embedding::text",
  },
];

export interface TableDigest {
  readonly table: string;
  readonly rows: number;
  readonly md5: string;
}

export interface CopyReport {
  readonly copied: readonly { table: string; rows: number }[];
  readonly source: readonly TableDigest[];
  readonly target: readonly TableDigest[];
  /** True when every table has the same row count and digest on both sides. */
  readonly matches: boolean;
}

export interface CopyOptions {
  readonly batchSize?: number;
  readonly onProgress?: (table: string, rows: number) => void;
}

type Queryable = Pick<pg.ClientBase, 'query'>;

/** Row count and an md5 over every row (in keyset order) for each corpus table. */
export async function corpusDigests(client: Queryable): Promise<TableDigest[]> {
  const out: TableDigest[] = [];
  for (const t of CORPUS_TABLES) {
    const { rows } = await client.query<{ rows: string; md5: string }>(
      `SELECT count(*)::text AS rows, md5(coalesce(string_agg(${t.digestRow}, E'\\n' ORDER BY ${t.order}), '')) AS md5 FROM ${t.name}`,
    );
    const row = rows[0];
    out.push({ table: t.name, rows: Number(row?.rows ?? 0), md5: row?.md5 ?? '' });
  }
  return out;
}

const keyColumn = (t: TableSpec): string => (t.identity ? 'id' : 'key');

async function copyTable(source: Queryable, target: Queryable, t: TableSpec, batchSize: number, onProgress?: (table: string, rows: number) => void): Promise<number> {
  // Every value travels as text (vectors as '[...]', timestamps with microseconds)
  // and the target casts it back to the column type.
  const select = t.columns.map((c) => `${c}::text AS ${c}`).join(', ');
  const overriding = t.identity ? ' OVERRIDING SYSTEM VALUE' : '';
  let after: string | null = null;
  let copied = 0;
  for (;;) {
    const where: string = after === null ? '' : t.identity ? 'WHERE src.id > $1::bigint' : 'WHERE src.key COLLATE "C" > $1';
    const params: unknown[] = after === null ? [batchSize] : [after, batchSize];
    const limit: string = after === null ? '$1' : '$2';
    // ORDER BY names the table column (src.id), not the text alias of the same name.
    const result: pg.QueryResult<Record<string, string | null>> = await source.query<Record<string, string | null>>(
      `SELECT ${select} FROM ${t.name} src ${where} ORDER BY src.${t.order} LIMIT ${limit}`,
      params,
    );
    const rows = result.rows;
    if (rows.length === 0) break;

    const values: (string | null)[] = [];
    const tuples = rows.map((row, i) => {
      for (const c of t.columns) values.push(row[c] ?? null);
      return `(${t.columns.map((_, j) => `$${i * t.columns.length + j + 1}`).join(', ')})`;
    });
    await target.query(`INSERT INTO ${t.name} (${t.columns.join(', ')})${overriding} VALUES ${tuples.join(', ')}`, values);

    copied += rows.length;
    onProgress?.(t.name, copied);
    after = rows[rows.length - 1]?.[keyColumn(t)] ?? null;
    if (rows.length < batchSize) break;
  }
  if (t.identity && copied > 0) {
    await target.query(`SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), (SELECT max(id) FROM ${t.name}))`);
  }
  return copied;
}

export async function copyCorpus(sourceUrl: string, targetUrl: string, options: CopyOptions = {}): Promise<CopyReport> {
  const batchSize = options.batchSize ?? 200;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new Error('batchSize must be an integer between 1 and 1000.');
  const source = new pg.Client({ connectionString: sourceUrl });
  const target = new pg.Client({ connectionString: targetUrl });
  await source.connect();
  try {
    await target.connect();
    try {
      // One consistent snapshot of the source, one all-or-nothing transaction on the target.
      await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await target.query('BEGIN');
      try {
        for (const t of CORPUS_TABLES) {
          const { rows } = await target.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${t.name}`);
          if (Number(rows[0]?.n ?? 0) > 0) throw new Error(`Target table ${t.name} is not empty; db:copy only fills an empty corpus.`);
        }
        const copied: { table: string; rows: number }[] = [];
        for (const t of CORPUS_TABLES) copied.push({ table: t.name, rows: await copyTable(source, target, t, batchSize, options.onProgress) });
        await target.query('COMMIT');
        await source.query('COMMIT');

        const [sourceDigests, targetDigests] = [await corpusDigests(source), await corpusDigests(target)];
        const matches = sourceDigests.every((s, i) => s.rows === targetDigests[i]?.rows && s.md5 === targetDigests[i].md5);
        return { copied, source: sourceDigests, target: targetDigests, matches };
      } catch (error) {
        await target.query('ROLLBACK').catch(() => undefined);
        await source.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    } finally {
      await target.end();
    }
  } finally {
    await source.end();
  }
}
