import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConversationRecord } from '../src/api-types.ts';
import { PgDb } from '../src/node/pg-db.ts';
import { NeonHttpDb } from '../src/workers/neon-http-db.ts';
import { FAKE_NEON_URL, installFakeNeonHttp, type FakeNeonHttp } from './neon-http-fake.ts';
import { PG_TEST_URL, temporarySchema } from './pg-schema.ts';

const unit = (i: number): number[] => Array.from({ length: 768 }, (_, k) => (k === i ? 1 : 0));
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const conversation = (id: string, over: Partial<ConversationRecord> = {}): ConversationRecord => ({
  id,
  createdAt: new Date('2026-11-26T10:00:00Z'),
  questionRedacted: 'How do I add a goal?',
  lang: 'en',
  status: 'answered',
  answer: 'Use the goals page [1].',
  sources: [{ n: 1, title: 'Goals', url: 'https://docs.test/goals#add', quotes: ['Add a goal from the settings'] }],
  articles: [],
  handoffOffered: false,
  answeredBy: 'gemini-3.5-flash-lite',
  floorHit: false,
  hedged: false,
  nearestUrl: 'https://docs.test/goals#add',
  nearestTitle: 'Goals',
  maxSimilarity: 0.81,
  latencyMs: 1200,
  generationRequests: 1,
  promptTokens: 1000,
  outputTokens: 100,
  thoughtsTokens: 0,
  costUsd: 0.0015,
  country: 'US',
  error: null,
  cached: false,
  ...over,
});

describe.skipIf(!PG_TEST_URL)('NeonHttpDb over a fake Neon HTTP endpoint on the local Postgres (pnpm test:db)', () => {
  let schema: { url: string; drop: () => Promise<void> };
  let fake: FakeNeonHttp;

  beforeAll(async () => {
    schema = await temporarySchema(PG_TEST_URL ?? '', 'test_neon');
    // Ingestion needs an interactive transaction, so the corpus is seeded with PgDb.
    const seed = new PgDb(schema.url);
    try {
      const sourceId = await seed.upsertSource({ key: 'demo', name: 'Demo', repoUrl: 'https://x.test/repo', baseUrl: 'https://docs.test', license: null, pinnedCommit: 'abc' });
      await seed.syncSource(sourceId, [
        {
          document: { path: 'goals.md', url: 'https://docs.test/goals', title: 'Goals', contentHash: 'h1', commitSha: 'abc' },
          chunks: [
            { ord: 0, headingPath: 'Goals > Add', anchor: 'add', url: 'https://docs.test/goals#add', content: 'Add a goal from the settings page.', tokens: 8, contentHash: 'c1', embedding: unit(0), embeddingModel: 'm' },
            { ord: 1, headingPath: 'Goals > Delete', anchor: 'delete', url: 'https://docs.test/goals#delete', content: 'Delete a goal with the trash icon.', tokens: 8, contentHash: 'c2', embedding: unit(1), embeddingModel: 'm' },
          ],
        },
      ]);
    } finally {
      await seed.close();
    }
    fake = installFakeNeonHttp(schema.url);
  });

  afterAll(async () => {
    await fake.restore();
    await schema.drop();
  });

  it('runs the read paths the engine uses with the same results and types as pg', async () => {
    const db = new NeonHttpDb(FAKE_NEON_URL);
    const pgDb = new PgDb(schema.url);
    try {
      await db.ping();
      expect(await db.searchVector(unit(1), 'm', 2)).toEqual(await pgDb.searchVector(unit(1), 'm', 2));
      expect(await db.searchFullText('how do I delete a goal', 5)).toEqual(await pgDb.searchFullText('how do I delete a goal', 5));
      const q = { query: 'add a goal', vector: unit(0), embeddingModel: 'm', vectorK: 5, ftsK: 5 };
      const candidates = await db.searchCandidates(q);
      expect(candidates.vector.length).toBeGreaterThan(0);
      expect(candidates).toEqual(await pgDb.searchCandidates(q));
      await db.putCachedEmbeddings([{ key: 'k1', model: 'm', dimensions: 768, taskType: 'RETRIEVAL_QUERY', vector: unit(3) }]);
      expect((await db.getCachedEmbeddings(['k1', 'missing'])).get('k1')).toEqual(unit(3));
      await db.recordApiUsage({ kind: 'api_embed_query', model: 'gen', requests: 2, estTokens: 10, httpStatus: 200, promptTokens: 5, outputTokens: 2 });
      expect(await db.sumApiRequestsSince(new Date(Date.now() - 60_000), 'gen')).toBe(2);
      expect(await db.sumApiRequestsByModelSince(new Date(Date.now() - 60_000), ['gen', 'other'])).toEqual(new Map([['gen', 2], ['other', 0]]));
    } finally {
      await db.close();
      await pgDb.close();
    }
  });

  it('rate limit: one HTTP batch per request, and concurrent requests of one hash are serialized', async () => {
    const now = new Date('2026-11-26T10:00:00Z');
    const dayStart = new Date('2026-11-26T00:00:00Z');
    const req = (ms: number) => ({ ipHash: 'hash-a', now: new Date(now.getTime() + ms), perMinute: 3, perDay: 5, dayStart });
    const before = fake.requests.length;
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => new NeonHttpDb(FAKE_NEON_URL).consumeRateLimit(req(i))));
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
    expect(fake.requests.slice(before)).toEqual(Array.from({ length: 5 }, () => ({ batch: true, statements: 2 })));

    const db = new NeonHttpDb(FAKE_NEON_URL);
    const blocked = await db.consumeRateLimit(req(10));
    expect(blocked).toMatchObject({ allowed: false, minuteCount: 3, dayCount: 3 });
    expect(blocked.oldestInMinute).toBeInstanceOf(Date);
    expect((blocked.oldestInMinute?.getTime() ?? 0) - now.getTime()).toBeLessThan(5);
    expect((await db.consumeRateLimit(req(61_000))).allowed).toBe(true);
    expect((await db.consumeRateLimit(req(122_000))).allowed).toBe(true);
    expect(await db.consumeRateLimit(req(183_000))).toMatchObject({ allowed: false, dayCount: 5 });
    expect((await db.consumeRateLimit({ ...req(183_000), ipHash: 'hash-b' })).allowed).toBe(true);
  });

  it('stores conversations and hand-offs, serves the admin views and purges in one batch', async () => {
    const db = new NeonHttpDb(FAKE_NEON_URL);
    await db.insertConversation(conversation(uuid(1)));
    await db.insertConversation(conversation(uuid(2), { createdAt: new Date('2026-11-26T11:00:00Z'), status: 'insufficient', questionRedacted: 'Can I pay with [redacted]?', sources: [], handoffOffered: true, costUsd: null, floorHit: true }));
    await db.insertConversation(conversation(uuid(3), { createdAt: new Date('2026-11-26T13:00:00Z'), status: 'region_blocked', questionRedacted: null, country: 'DE', latencyMs: 5 }));
    expect(await db.getConversation(uuid(1))).toEqual(conversation(uuid(1)));
    expect((await db.listConversations({ limit: 10, status: 'insufficient' })).map((c) => c.id)).toEqual([uuid(2)]);

    expect((await db.insertHandoff({ id: uuid(50), conversationId: uuid(2), createdAt: new Date('2026-11-26T11:01:00Z'), noteRedacted: null, deliveryStatus: 'pending' })).created).toBe(true);
    expect(await db.insertHandoff({ id: uuid(51), conversationId: uuid(2), createdAt: new Date(), noteRedacted: 'x', deliveryStatus: 'pending' })).toMatchObject({ created: false, handoff: { id: uuid(50) } });
    await db.updateHandoffDelivery(uuid(50), 'delivered', new Date('2026-11-26T11:01:01Z'));
    expect(await db.listHandoffs({ limit: 10 })).toEqual([expect.objectContaining({ id: uuid(50), deliveryStatus: 'delivered', status: 'insufficient' })]);
    expect(await db.gapRows({ since: new Date('2026-11-01T00:00:00Z'), limit: 10 })).toEqual([expect.objectContaining({ questionRedacted: 'Can I pay with [redacted]?', nearestTitle: 'Goals' })]);
    const daily = await db.dailyStats(new Date('2026-11-26T00:00:00Z'));
    expect(daily.conversations[0]).toMatchObject({ day: '2026-11-26', total: 3, byStatus: { answered: 1, insufficient: 1, region_blocked: 1 } });

    // The answer cache over HTTP: parameters (timestamptz, uuid, jsonb, booleans) and the corpus-version subquery.
    const entry = {
      questionKey: 'k1',
      questionNorm: 'how do i add a goal',
      engine: 'cache-v1',
      createdAt: new Date('2026-11-26T10:00:00Z'),
      originConversationId: uuid(1),
      status: 'answered' as const,
      answer: 'Use the goals page [1].',
      sources: [{ n: 1, title: 'Goals', url: 'https://docs.test/goals#add', quotes: ['Add a goal from the settings'] }],
      articles: [],
      handoffOffered: false,
      answeredBy: 'gemini-3.5-flash-lite',
      floorHit: false,
      nearestUrl: 'https://docs.test/goals#add',
      nearestTitle: 'Goals',
      maxSimilarity: 0.81,
    };
    const fresh = new Date('2026-11-20T00:00:00Z');
    expect(await db.putCachedAnswer(entry, { mode: 'if-expired', freshSince: fresh })).toBe(true);
    expect(await db.putCachedAnswer({ ...entry, answer: 'Other.' }, { mode: 'if-expired', freshSince: fresh })).toBe(false);
    expect((await db.getCachedAnswers(['k1'], fresh)).get('k1')).toEqual({ ...entry, corpusVersion: 'demo@abc' });
    expect(await db.putCachedAnswer({ ...entry, answer: 'Refreshed [1].' }, { mode: 'replace' })).toBe(true);
    expect((await db.getCachedAnswers(['k1'], fresh)).get('k1')?.answer).toBe('Refreshed [1].');

    const before = fake.requests.length;
    const purged = await db.purgeExpired({
      conversationsBefore: new Date('2026-11-26T11:30:00Z'),
      rateLimitBefore: new Date('2026-11-26T10:01:30Z'),
      answerCacheBefore: new Date('2026-11-26T10:00:00Z'),
    });
    expect(purged).toEqual({ conversations: 2, handoffs: 1, rateLimitEvents: 4, answerCache: 1 });
    expect(fake.requests.slice(before)).toEqual([{ batch: true, statements: 4 }]);
  });

  it('rolls back a failing batch and refuses interactive transactions (ingestion stays on Node)', async () => {
    const db = new NeonHttpDb(FAKE_NEON_URL);
    await expect(db.syncSource(1, [])).rejects.toThrow(/Interactive transactions are not available over Neon HTTP/);
    await expect(db.purgeExpired({ conversationsBefore: new Date('invalid'), rateLimitBefore: new Date(), answerCacheBefore: new Date() })).rejects.toThrow();
    expect((await db.listConversations({ limit: 10 })).map((c) => c.id)).toEqual([uuid(3)]);
  });
});
