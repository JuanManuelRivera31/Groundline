import { parseConfig } from '@groundline/core';
import { describe, expect, it } from 'vitest';
import { CACHE_FORMAT, CACHE_REFRESH_HEADER, cacheKeyFor, cacheSkipReason, engineFingerprint, normalizeQuestion } from '../src/answer-cache.ts';
import { runRetention } from '../src/app.ts';
import { ApiConfigError, parseApiConfig } from '../src/config.ts';
import { ADMIN_TOKEN, answeredReply, apiEnv, engineEnv, harness, json, MODELS, statusReply, TRIAL_TEXT, TRIAL_URL, type HarnessOptions } from './harness.ts';

const Q = 'How long is the free trial?';
const DAY_MS = 86_400_000;
const START = Date.UTC(2026, 11, 10, 15, 0, 0);

/** A harness with the answer cache on (7 days unless the test says otherwise). */
function cached(options: HarnessOptions = {}) {
  return harness({ start: START, ...options, env: { ANSWER_CACHE_TTL_DAYS: '7', ...options.env } });
}

const generated = (h: ReturnType<typeof harness>): number => MODELS.reduce((n, m) => n + (h.generation.get(m)?.requests.length ?? 0), 0);
const lastLog = (h: ReturnType<typeof harness>): Record<string, unknown> => {
  const line = [...h.logs].reverse().find((l) => l.includes('"event":"ask"'));
  return line ? (JSON.parse(line) as Record<string, unknown>) : {};
};
const admin = (h: ReturnType<typeof harness>, path: string, init: RequestInit = {}) =>
  h.request(path, { ...init, headers: { authorization: `Bearer ${ADMIN_TOKEN}`, 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });
const lookup = (h: ReturnType<typeof harness>, questions: unknown, headers: Record<string, string> = {}) =>
  admin(h, '/v1/admin/cache/lookup', { method: 'POST', body: JSON.stringify({ questions }), headers });

describe('answer cache: hit and miss', () => {
  it('a miss runs the engine and stores the answer; the same question again is served from the cache without Gemini', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    const first = await json(await h.ask({ question: Q }));
    expect(first).toMatchObject({ status: 'answered', cached: false, cached_at: null });
    expect(h.store.answerCache.size).toBe(1);
    expect(lastLog(h)).toMatchObject({ cache: 'miss' });
    const writtenAt = new Date(h.now()).toISOString();

    h.advance(60_000);
    const embeddings = h.embedding.calls.length;
    // Case, spacing and trailing punctuation do not matter.
    const second = await json(await h.ask({ question: '  how LONG is the   free trial  ' }, { 'x-test-ip': '203.0.113.9' }));
    expect(second).toMatchObject({ status: 'answered', answer: first.answer, sources: first.sources, handoff_offered: false, cached: true, cached_at: writtenAt });
    expect(second.conversation_id).not.toBe(first.conversation_id);
    expect(generated(h)).toBe(1);
    expect(h.embedding.calls.length).toBe(embeddings);
    expect(lastLog(h)).toMatchObject({ cache: 'hit', status: 'answered' });

    const row = h.store.conversations.get(String(second.conversation_id));
    expect(row).toMatchObject({
      cached: true,
      status: 'answered',
      answeredBy: 'gen-a',
      questionRedacted: 'how LONG is the   free trial',
      generationRequests: 0,
      promptTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      nearestUrl: TRIAL_URL,
    });
    expect(h.store.conversations.get(String(first.conversation_id))?.cached).toBe(false);
  });

  it('a different question is a miss', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply(), answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    const other = await json(await h.ask({ question: 'How long is the free trial for teams?' }));
    expect(other.cached).toBe(false);
    expect(lastLog(h)).toMatchObject({ cache: 'miss' });
  });

  it('serves a cached answer even when the daily AI budget is spent (no articles-only)', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    for (const m of MODELS) h.store.usage.push({ kind: 'generate', model: m, requests: 150, estTokens: 0, httpStatus: 200, ts: new Date() });
    const body = await json(await h.ask({ question: Q }, { 'x-test-ip': '203.0.113.9' }));
    expect(body).toMatchObject({ status: 'answered', cached: true });
  });

  it('never serves a cached answer to a blocked region', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    const body = await json(await h.ask({ question: Q }, { 'x-test-ip': '203.0.113.9', 'x-test-country': 'DE' }));
    expect(body).toMatchObject({ status: 'region_blocked', cached: false, cached_at: null });
  });

  it('stores each valid engine outcome: answered, insufficient below the floor (no model), handoff and declined', async () => {
    const h = cached({
      replies: { 'gen-a': [statusReply('handoff', 'A person from our team must handle refunds.', 'refund request'), statusReply('declined', 'I can only help with questions about this product.')] },
    });
    h.seedFor('refund me', TRIAL_URL, 'Free trial', TRIAL_TEXT);
    h.seedFor('who is better', TRIAL_URL, 'Free trial', TRIAL_TEXT);
    const statuses: string[] = [];
    for (const q of ['Can I pay with bitcoin?', 'refund me', 'who is better']) {
      statuses.push(String((await json(await h.ask({ question: q }, { 'x-test-ip': `203.0.113.${String(statuses.length + 1)}` }))).status));
    }
    expect(statuses).toEqual(['insufficient', 'handoff', 'declined']);
    expect([...h.store.answerCache.values()].map((e) => [e.status, e.floorHit]).sort()).toEqual([
      ['declined', false],
      ['handoff', false],
      ['insufficient', true],
    ]);
    const again = await json(await h.ask({ question: 'can i pay with bitcoin' }, { 'x-test-ip': '203.0.113.50' }));
    expect(again).toMatchObject({ status: 'insufficient', cached: true, handoff_offered: true });
  });
});

describe('answer cache: never stored', () => {
  it('unavailable (both models fail): nothing stored, the next identical question runs the engine again', async () => {
    const h = cached({ replies: { 'gen-a': [new Error('down'), answeredReply()], 'gen-b': [new Error('down')] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    expect((await json(await h.ask({ question: Q }))).status).toBe('unavailable');
    expect(h.store.answerCache.size).toBe(0);
    expect(lastLog(h)).toMatchObject({ cache: 'miss', cache_skip: 'status' });
    const retry = await json(await h.ask({ question: Q }));
    expect(retry).toMatchObject({ status: 'answered', cached: false });
    expect(h.store.answerCache.size).toBe(1);
  });

  it('articles_only (daily budget spent) and region_blocked are never stored', async () => {
    const h = cached();
    h.seedFor('unrelated vector', TRIAL_URL, 'Free trial', TRIAL_TEXT);
    for (const m of MODELS) h.store.usage.push({ kind: 'generate', model: m, requests: 150, estTokens: 0, httpStatus: 200, ts: new Date() });
    expect((await json(await h.ask({ question: 'how long does the free trial last' }))).status).toBe('articles_only');
    expect((await json(await h.ask({ question: Q }, { 'x-test-country': 'FR' }))).status).toBe('region_blocked');
    expect(h.store.answerCache.size).toBe(0);
  });

  it('an "insufficient" caused by unusable model output is served but not stored', async () => {
    const h = cached({ replies: { 'gen-a': [{ text: 'not json at all' }] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    const body = await json(await h.ask({ question: Q }));
    expect(body.status).toBe('insufficient');
    expect(h.store.conversations.get(String(body.conversation_id))?.error).toMatch(/^invalid_output/);
    expect(h.store.answerCache.size).toBe(0);
    expect(lastLog(h)).toMatchObject({ cache_skip: 'error' });
  });

  it('a fallback-model answer is delivered but not stored; the next identical question runs the engine again', async () => {
    const h = cached({ replies: { 'gen-a': [new Error('503 high demand'), answeredReply('From the primary [S1].')], 'gen-b': [answeredReply('From the fallback [S1].')] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    const first = await json(await h.ask({ question: Q }));
    expect(first).toMatchObject({ status: 'answered', answer: 'From the fallback [1].', cached: false });
    expect(h.store.conversations.get(String(first.conversation_id))?.answeredBy).toBe('gen-b');
    expect(h.store.answerCache.size).toBe(0);
    expect(lastLog(h)).toMatchObject({ cache: 'miss', cache_skip: 'fallback' });

    const second = await json(await h.ask({ question: Q }));
    expect(second).toMatchObject({ answer: 'From the primary [1].', cached: false });
    expect(h.store.answerCache.size).toBe(1);
  });

  it("a fallback answer because the primary's daily cap is spent is not stored either", async () => {
    const h = cached({ replies: { 'gen-b': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    h.store.usage.push({ kind: 'generate', model: 'gen-a', requests: 150, estTokens: 0, httpStatus: 200, ts: new Date() });
    const body = await json(await h.ask({ question: Q }));
    expect(body).toMatchObject({ status: 'answered', cached: false });
    expect(h.store.answerCache.size).toBe(0);
  });

  it('a question changed by PII redaction is answered but never stored', async () => {
    const PII_Q = 'I am jane.doe@example.com, call me at +1 (555) 123-4567. How long is the free trial?';
    const REDACTED_Q = 'I am [redacted], call me at [redacted]. How long is the free trial?';
    const h = cached({ replies: { 'gen-a': [answeredReply(), answeredReply()] } });
    h.seedFor(REDACTED_Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    const first = await json(await h.ask({ question: PII_Q }));
    expect(first).toMatchObject({ status: 'answered', cached: false });
    expect(h.store.answerCache.size).toBe(0);
    expect(lastLog(h)).toMatchObject({ cache: 'miss', cache_skip: 'pii' });
    const again = await json(await h.ask({ question: PII_Q }));
    expect(again.cached).toBe(false);
    expect(generated(h)).toBe(2);
    expect(h.store.answerCache.size).toBe(0);
    expect(h.logs.join('\n')).not.toContain('jane');
  });

  it('ANSWER_CACHE_TTL_DAYS=0 turns the cache off: no lookup, no write', async () => {
    const h = cached({ env: { ANSWER_CACHE_TTL_DAYS: '0' }, replies: { 'gen-a': [answeredReply(), answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    h.store.cacheReadFails = true; // would fail loudly if a lookup happened
    await h.ask({ question: Q });
    const second = await json(await h.ask({ question: Q }));
    expect(second.cached).toBe(false);
    expect(generated(h)).toBe(2);
    expect(h.store.answerCache.size).toBe(0);
    expect(lastLog(h)).toMatchObject({ cache: 'off' });
    expect(h.logs.join('\n')).not.toContain('answer_cache_error');
  });

  it('a failing lookup counts as a miss and is logged without the question', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    h.store.cacheReadFails = true;
    const res = await h.ask({ question: Q });
    expect(res.status).toBe(200);
    expect((await json(res)).status).toBe('answered');
    const logs = h.logs.join('\n');
    expect(logs).toContain('"event":"answer_cache_error"');
    expect(logs).not.toContain('free trial');
    expect(logs).not.toContain('a customer question');
  });
});

describe('answer cache: invalidation', () => {
  it('expires after ANSWER_CACHE_TTL_DAYS', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply(), answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    h.advance(7 * DAY_MS - 1);
    expect((await json(await h.ask({ question: Q }))).cached).toBe(true);
    h.advance(2);
    const expired = await json(await h.ask({ question: Q }));
    expect(expired.cached).toBe(false);
    expect(generated(h)).toBe(2);
    // The expired entry was replaced by the new answer.
    expect((await json(await h.ask({ question: Q }))).cached).toBe(true);
  });

  it('a re-ingest at another corpus commit makes every entry a miss', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply(), answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    h.store.corpusVersion = 'plausible@def456';
    expect((await json(await h.ask({ question: Q }))).cached).toBe(false);
    expect(generated(h)).toBe(2);
  });

  it('a change of prompt version makes the stored entry a miss (same table, another engine)', async () => {
    const before = cached({ replies: { 'gen-a': [answeredReply()] } });
    before.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await before.ask({ question: Q });

    const sameEngine = cached({ replies: { 'gen-a': [answeredReply()] } });
    const newPrompt = cached({ engine: { ANSWER_PROMPT_VERSION: 'v3' }, replies: { 'gen-a': [answeredReply()] } });
    for (const h of [sameEngine, newPrompt]) {
      h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
      for (const [k, v] of before.store.answerCache) h.store.answerCache.set(k, v);
    }
    expect((await json(await sameEngine.ask({ question: Q }))).cached).toBe(true);
    expect((await json(await newPrompt.ask({ question: Q }))).cached).toBe(false);
    expect(generated(newPrompt)).toBe(1);
  });

  it('the key depends on the prompt, the embedding model and size, the floor, retrieval and the chain', async () => {
    const key = async (over: Record<string, string>) => (await cacheKeyFor(parseConfig(engineEnv(over)), 'How long is the free trial?')).key;
    const base = await key({});
    expect(await key({})).toBe(base);
    for (const over of [
      { ANSWER_PROMPT_VERSION: 'v3' },
      { EMBEDDING_MODEL: 'other-embedding' },
      { EMBEDDING_DIMS: '16' },
      { ANSWER_FLOOR: '0.650' },
      { RETRIEVAL_CANDIDATES: '30' },
      { ANSWER_SOURCES: '5' },
      { RETRIEVAL_MODE: 'hybrid' },
      { GEN_MODELS: 'gen-b,gen-a' },
    ]) {
      expect(await key(over), JSON.stringify(over)).not.toBe(base);
    }
    // Settings that do not change the answer's content leave the key alone.
    expect(await key({ HEDGE_AFTER_MS: '3000', GEN_LIVE_BUDGET_MS: '5000' })).toBe(base);
    expect(engineFingerprint(parseConfig(engineEnv()))).toMatch(new RegExp(`^${CACHE_FORMAT} prompt=v4 embed=fake-embedding@8 floor=0\\.6 retrieval=vector:20:6 chain=gen-a>gen-b$`));
  });

  it('normalizes case, spaces and punctuation at the ends only', () => {
    expect(normalizeQuestion('  ¿Cómo   EXCLUYO mi IP?? ')).toBe('cómo excluyo mi ip');
    expect(normalizeQuestion('How do I add a goal?')).toBe(normalizeQuestion('how do i add a goal'));
    expect(normalizeQuestion('What is v1.2?')).toBe('what is v1.2');
    expect(normalizeQuestion('Can I pay? With cards')).not.toBe(normalizeQuestion('Can I pay with cards'));
  });

  it('cacheSkipReason: status, engine error, PII, then fallback; the primary or a floor hit is stored', () => {
    const ok = { status: 'answered' as const, error: null, answeredBy: 'gen-a', floorHit: false };
    expect(cacheSkipReason(ok, 'gen-a', 0)).toBeNull();
    expect(cacheSkipReason({ ...ok, status: 'insufficient', answeredBy: null, floorHit: true }, 'gen-a', 0)).toBeNull();
    expect(cacheSkipReason({ ...ok, status: 'unavailable' }, 'gen-a', 0)).toBe('status');
    expect(cacheSkipReason({ ...ok, status: 'insufficient', error: 'no_valid_citations' }, 'gen-a', 0)).toBe('error');
    expect(cacheSkipReason(ok, 'gen-a', 1)).toBe('pii');
    expect(cacheSkipReason({ ...ok, answeredBy: 'gen-b' }, 'gen-a', 0)).toBe('fallback');
  });
});

describe('answer cache: per-IP limit and refresh', () => {
  it('hits count against the per-IP limit: 3 per minute, 15 per UTC day', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q }, { 'x-test-ip': '198.51.100.200' });
    const ip = { 'x-test-ip': '192.0.2.10' };
    for (let i = 0; i < 3; i++) expect((await json(await h.ask({ question: Q }, ip))).cached).toBe(true);
    const limited = await h.ask({ question: Q }, ip);
    expect(limited.status).toBe(429);
    expect(await json(limited)).not.toHaveProperty('answer');

    for (let i = 3; i < 15; i++) {
      h.advance(61_000);
      expect((await h.ask({ question: Q }, ip)).status).toBe(200);
    }
    h.advance(61_000);
    expect((await h.ask({ question: Q }, ip)).status).toBe(429);
    expect(generated(h)).toBe(1);
  });

  it('an admin refresh (header + valid token) replaces a fresh entry; it still counts against the per-IP limit', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply('Old answer [S1].'), answeredReply('New answer [S1].')] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    h.advance(DAY_MS);
    const refreshed = await json(await h.ask({ question: Q }, { [CACHE_REFRESH_HEADER]: '1', authorization: `Bearer ${ADMIN_TOKEN}` }));
    expect(refreshed).toMatchObject({ answer: 'New answer [1].', cached: false });
    expect(lastLog(h)).toMatchObject({ cache: 'refresh' });
    expect(h.store.demoRequests).toHaveLength(2);

    const hit = await json(await h.ask({ question: Q }, { 'x-test-ip': '203.0.113.9' }));
    expect(hit).toMatchObject({ answer: 'New answer [1].', cached: true, cached_at: new Date(START + DAY_MS).toISOString() });
  });

  it('ignores the refresh header without a token or with a wrong one: the request is a normal hit', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    const noToken = await json(await h.ask({ question: Q }, { [CACHE_REFRESH_HEADER]: '1' }));
    const badToken = await json(await h.ask({ question: Q }, { [CACHE_REFRESH_HEADER]: '1', authorization: 'Bearer not-the-admin-token-0123456789abcdef' }));
    expect([noToken.cached, badToken.cached]).toEqual([true, true]);
    expect(generated(h)).toBe(1);
  });

  it('a refresh whose new answer is not cacheable (fallback or unavailable) keeps the old entry', async () => {
    const h = cached({
      replies: { 'gen-a': [answeredReply('Old answer [S1].'), new Error('down'), new Error('down')], 'gen-b': [answeredReply('Fallback [S1].'), new Error('down')] },
    });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    const refresh = { [CACHE_REFRESH_HEADER]: '1', authorization: `Bearer ${ADMIN_TOKEN}` };
    expect((await json(await h.ask({ question: Q }, refresh))).answer).toBe('Fallback [1].');
    expect((await json(await h.ask({ question: Q }, refresh))).status).toBe('unavailable');
    h.advance(61_000);
    expect(await json(await h.ask({ question: Q }))).toMatchObject({ answer: 'Old answer [1].', cached: true, cached_at: new Date(START).toISOString() });
  });
});

describe('answer cache: admin views, retention and config', () => {
  it('/v1/admin/daily reports hits and the hit rate; cached answers are not model-eligible and have their own latency', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    await h.ask({ question: Q }, { 'x-test-ip': '203.0.113.1' });
    await h.ask({ question: Q }, { 'x-test-ip': '203.0.113.2' });
    await h.ask({ question: Q }, { 'x-test-ip': '203.0.113.3', 'x-test-country': 'DE' });
    const body = await json(await admin(h, '/v1/admin/daily?days=1'));
    const [day] = body.days as Record<string, unknown>[];
    expect(day).toMatchObject({
      conversations: 4,
      model_eligible: 1,
      unavailable: 0,
      availability: 1,
      cache: { hits: 2, lookups: 3, hit_rate: 2 / 3 },
      cached_latency_ms: { p50: 0, p95: 0 },
    });
    const list = await json(await admin(h, '/v1/admin/conversations?limit=10'));
    expect((list.items as { cached: boolean }[]).map((c) => c.cached).sort()).toEqual([false, false, true, true]);
  });

  it('POST /v1/admin/cache/lookup reports fresh entries with the /v1/ask key, needs the token, spends no quota', async () => {
    const h = cached({ env: { ANSWER_CACHE_TTL_DAYS: '30' }, replies: { 'gen-a': [answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    const requests = h.store.demoRequests.length;

    const res = await lookup(h, ['how long is the FREE trial', 'Do you have a mobile app?']);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      ttl_days: 30,
      items: [
        { question: 'how long is the FREE trial', cached: true, cached_at: new Date(START).toISOString(), expires_at: new Date(START + 30 * DAY_MS).toISOString(), status: 'answered' },
        { question: 'Do you have a mobile app?', cached: false, cached_at: null, expires_at: null, status: null },
      ],
    });
    expect(h.store.demoRequests).toHaveLength(requests);
    expect(generated(h)).toBe(1);

    const anonymous = await h.request('/v1/admin/cache/lookup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ questions: [Q] }) });
    expect(anonymous.status).toBe(401);
    for (const bad of [[], [''], [42], Array.from({ length: 21 }, () => Q), ['x'.repeat(501)], 'not an array']) {
      expect((await lookup(h, bad)).status).toBe(400);
    }
  });

  it('lookup with the cache off reports nothing cached', async () => {
    const h = harness();
    expect(await json(await lookup(h, [Q]))).toEqual({ ttl_days: 0, items: [{ question: Q, cached: false, cached_at: null, expires_at: null, status: null }] });
  });

  it('retention deletes entries older than the TTL, and every entry when the cache is off', async () => {
    const h = cached({ replies: { 'gen-a': [answeredReply(), answeredReply()] } });
    h.seedFor(Q, TRIAL_URL, 'Free trial', TRIAL_TEXT);
    await h.ask({ question: Q });
    expect((await runRetention(h.store, h.config, h.now() + 6 * DAY_MS)).answerCache).toBe(0);
    expect((await runRetention(h.store, h.config, h.now() + 7 * DAY_MS)).answerCache).toBe(1);
    expect(h.store.answerCache.size).toBe(0);

    await h.ask({ question: Q }, { 'x-test-ip': '203.0.113.9' }); // a miss again: the engine answers and stores it
    expect(h.store.answerCache.size).toBe(1);
    expect((await runRetention(h.store, { ...h.config, answerCacheTtlDays: 0 }, h.now())).answerCache).toBe(1);
  });

  it('ANSWER_CACHE_TTL_DAYS: 7 by default (never above retention), 0 allowed, above RETENTION_DAYS refused', () => {
    expect(parseApiConfig(apiEnv({ ANSWER_CACHE_TTL_DAYS: '' }), 'node').answerCacheTtlDays).toBe(7);
    expect(parseApiConfig(apiEnv({ ANSWER_CACHE_TTL_DAYS: '', RETENTION_DAYS: '3' }), 'node').answerCacheTtlDays).toBe(3);
    expect(parseApiConfig(apiEnv({ ANSWER_CACHE_TTL_DAYS: '0' }), 'node').answerCacheTtlDays).toBe(0);
    expect(parseApiConfig(apiEnv({ ANSWER_CACHE_TTL_DAYS: '30', RETENTION_DAYS: '30' }), 'node').answerCacheTtlDays).toBe(30);
    expect(() => parseApiConfig(apiEnv({ ANSWER_CACHE_TTL_DAYS: '31', RETENTION_DAYS: '30' }), 'node')).toThrow(ApiConfigError);
    expect(() => parseApiConfig(apiEnv({ ANSWER_CACHE_TTL_DAYS: '-1' }), 'node')).toThrow(ApiConfigError);
  });
});
