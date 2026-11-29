import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyCorpus, corpusDigests } from '../src/node/copy-corpus.ts';
import { PgDb } from '../src/node/pg-db.ts';
import { PG_TEST_URL, temporarySchema } from './pg-schema.ts';

const unit = (i: number): number[] => Array.from({ length: 768 }, (_, k) => (k === i ? 1 : k === i + 1 ? 0.123456789 : 0));

describe.skipIf(!PG_TEST_URL)('copyCorpus between two schemas (pnpm test:db)', () => {
  let from: { url: string; drop: () => Promise<void> };
  let to: { url: string; drop: () => Promise<void> };

  beforeAll(async () => {
    from = await temporarySchema(PG_TEST_URL ?? '', 'test_copy_src');
    to = await temporarySchema(PG_TEST_URL ?? '', 'test_copy_dst');
    const db = new PgDb(from.url);
    try {
      const sourceId = await db.upsertSource({ key: 'demo', name: 'Demo', repoUrl: 'https://x.test/repo', baseUrl: 'https://docs.test', license: 'CC BY-SA 4.0', pinnedCommit: 'abc' });
      const docs = Array.from({ length: 3 }, (_, d) => ({
        document: { path: `d${d}.md`, url: `https://docs.test/d${d}`, title: `Doc ${d}`, contentHash: `h${d}`, commitSha: 'abc' },
        chunks: Array.from({ length: 4 }, (_, c) => ({
          ord: c,
          headingPath: `Doc ${d} > Part ${c}`,
          anchor: c === 0 ? null : `part-${c}`,
          url: `https://docs.test/d${d}#part-${c}`,
          content: `Content ${d}.${c} with ñ, quotes ' " and a backslash \\.`,
          tokens: 10 + c,
          contentHash: `c${d}${c}`,
          embedding: unit(d * 4 + c),
          embeddingModel: 'm',
        })),
      }));
      await db.syncSource(sourceId, docs);
      await db.putCachedEmbeddings(
        [
          { key: 'b'.repeat(64), model: 'm', dimensions: 768, taskType: 'RETRIEVAL_QUERY', vector: unit(1) },
          { key: 'a'.repeat(64), model: 'm', dimensions: 768, taskType: 'RETRIEVAL_DOCUMENT', vector: unit(2) },
          { key: `0${'f'.repeat(63)}`, model: 'm', dimensions: 768, taskType: 'RETRIEVAL_QUERY', vector: unit(3) },
        ],
      );
    } finally {
      await db.close();
    }
  });

  afterAll(async () => {
    await from.drop();
    await to.drop();
  });

  it('copies every corpus row with the same ids, vectors and digests, in small batches', async () => {
    const progress: string[] = [];
    const report = await copyCorpus(from.url, to.url, { batchSize: 5, onProgress: (t, n) => progress.push(`${t}:${n}`) });
    expect(report.copied).toEqual([
      { table: 'sources', rows: 1 },
      { table: 'documents', rows: 3 },
      { table: 'chunks', rows: 12 },
      { table: 'embedding_cache', rows: 3 },
    ]);
    expect(progress).toContain('chunks:10');
    expect(report.matches).toBe(true);
    expect(report.target).toEqual(report.source);

    // The target answers the same search and full-text queries, and its identity sequences moved on.
    const a = new PgDb(from.url);
    const b = new PgDb(to.url);
    try {
      const v = unit(5);
      expect(await b.searchVector(v, 'm', 5)).toEqual(await a.searchVector(v, 'm', 5));
      expect(await b.searchFullText('Content 2.3', 5)).toEqual(await a.searchFullText('Content 2.3', 5));
      expect(await b.getCachedEmbeddings(['b'.repeat(64)])).toEqual(await a.getCachedEmbeddings(['b'.repeat(64)]));
      const sourceId = await b.upsertSource({ key: 'second', name: 'Second', repoUrl: 'https://x.test/2', baseUrl: 'https://docs2.test', license: null, pinnedCommit: 'def' });
      expect(sourceId).toBeGreaterThan(1);
    } finally {
      await a.close();
      await b.close();
    }
  });

  it('refuses a target whose corpus is not empty, without writing anything', async () => {
    const before = await digests(to.url);
    await expect(copyCorpus(from.url, to.url)).rejects.toThrow(/sources is not empty/);
    expect(await digests(to.url)).toEqual(before);
  });
});

async function digests(url: string): Promise<unknown> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await corpusDigests(client);
  } finally {
    await client.end();
  }
}
